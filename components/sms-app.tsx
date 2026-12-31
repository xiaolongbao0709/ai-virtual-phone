"use client";

import { scrollWithin } from "@/lib/scroll-within";
import { RetryNoteDialog } from "@/components/chat/retry-note-dialog";
import { buildRetryNote } from "@/lib/retry-note";
import { useEffect, useRef, useState } from "react";
import { Plus, Image as ImageIcon, Wallpaper, Camera, Check, ChevronLeft, ArrowUp, ListFilter, MessageCircle, Smile, VenetianMask, Ban, Phone, Video, Sticker as StickerIcon, Brain, Search, SquarePen, X, Mail, BellOff, Users, MessageSquarePlus } from "lucide-react";
import { hydrateKvDb, kvGet, kvSet } from "@/lib/kv-db";
import { loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import { loadApiConfigs, loadBindingConfig, loadWorldBooks, resolveAuxiliaryApiConfig, resolveBinding, resolveUserIdentity } from "@/lib/settings-storage";
import { simpleLLMCallPreferStream } from "@/lib/simple-llm-stream";
import { generateImageFromConfiguredApi } from "@/lib/image-generation-service";
import { getCurrentCalendarScheduleForPrompt } from "@/lib/calendar-storage";
import { loadImageGenerationSettings } from "@/lib/settings-storage";
import { sendLLMRequest } from "@/lib/chat-engine";
import { resolveVisionConfig } from "@/lib/chat-vision";
import type { LLMMessage } from "@/lib/llm-prompt-assembler";
import { translateReasoningText } from "@/lib/reasoning-translate";
import type { ChatMessage } from "@/lib/chat-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "@/lib/memory-service";
import { incrementCoreMemoryCounter, loadMemoryConfig, saveMemoryEntry } from "@/lib/memory-storage";
import { maybeRunCoreMemoryPipeline } from "@/lib/core-memory-builder";
import { generateEmbedding, resolveEmbeddingModel } from "@/lib/memory-embedding";
import { ForwardSheet } from "@/components/chat/chat-record";
import { formatCoreMemories, formatLongTermMemories } from "@/lib/memory-injector";
import { createOrGetSession, loadChatSessions, loadChatMessages, loadChatAppSettings, pushChatMessage } from "@/lib/chat-storage";
import { shouldSendChatInputOnEnter } from "@/lib/chat-input-keyboard";
import { DEFAULT_SMS_SETTINGS, SMS_NOTICE_EVENT, SMS_STORE_KEY, SMS_UPDATED_EVENT, smsUnreadTotal, type SmsNoticeDetail, type SmsSettings } from "@/lib/sms-context";
import { SmsSettingsPage } from "@/components/sms-settings";
import { EmojiPanel, StickerPanel } from "@/components/chat/emoji-panel";
import { getBlockState, setBlock, UNBLOCK_TAG } from "@/lib/chat-block";
import { playSound } from "@/lib/sound-effects";
import { sendBrowserNotification } from "@/lib/browser-notification";
import { VISION_PRECISION, visionPrecision } from "@/lib/image-memory";
import { relationPrompt } from "@/lib/relationship";
import { SessionCustomCSS } from "@/components/ui/session-custom-css";
import { IosMessageMenu, MessageDecor } from "@/components/chat/ios-message-menu";
import "@/components/chat/chat-classic.css";
import { startSmsCall } from "@/components/sms-call-host";
import { useWechatHoldVoice } from "@/components/chat/wechat-hold-voice";

type Sticker = { name: string; url: string };
type Msg = { id: string; me: boolean; text: string; at: number; reaction?: string; attachedSticker?: Sticker; quote?: string; retracted?: boolean; image?: string; subtext?: string; imageDesc?: string; readAt?: number; anon?: boolean; audio?: string };
type Thread = { muted?: boolean; shared?: boolean; pinned?: boolean; messages: Msg[]; unread: number; error?: string; background?: string; summarizedAt?: number; harassAt?: number; harassCount?: number; anon?: boolean; alt?: Alt; blocked?: "me" | "char"; altAt?: number; fired?: Record<string, string>; settings?: Partial<SmsSettings> };
type Store = Record<string, Thread>;
// 小号会话的 key 是 `角色id~小号id`，主号的 key 就是角色 id
type Alt = { by: "me" | "char"; number: string; revealed?: boolean };
const BLOCK_TAG = "[拉黑此号]";
const UNMASK_TAG = "[掉马]";
const MAX_CHAR_ALTS = 5;

const KEY = SMS_STORE_KEY;
const EVENT = SMS_UPDATED_EVENT;
const OPEN_EVENT = "sms-open-thread";
let openRequest: string | null = null; // 点横幅时要打开的会话，短信应用挂载后读取
export function openSmsThread(key: string) {
    openRequest = key;
    window.dispatchEvent(new Event(OPEN_EVENT));
}
const pending = new Set<string>(); // 模块级：退出短信后回复照常完成
let openId: string | null = null;
const aborters = new Map<string, AbortController>();
const waiting = new Set<string>(); // 还没“看到”短信，不显示正在输入
const drafts = new Map<string, string>(); // 未发送的草稿，本次运行内保留

const read = (): Store => { try { return JSON.parse(kvGet(KEY) || "{}"); } catch { return {}; } };
const settingsOf = (t?: Thread): SmsSettings => ({ ...DEFAULT_SMS_SETTINGS, ...t?.settings });
function patch(id: string, fn: (t: Thread) => Thread | null) {
    const store = read();
    const next = fn(store[id] ?? { messages: [], unread: 0 });
    if (next) store[id] = next; else delete store[id];
    kvSet(KEY, JSON.stringify(store));
    window.dispatchEvent(new Event(EVENT));
}
const altKeys = (store: Store, id: string, by: Alt["by"]) => Object.keys(store).filter(k => k.startsWith(`${id}~`) && store[k].alt?.by === by);
const masked = (t?: Thread) => t?.alt?.by === "char" && !t.alt.revealed;
function createAlt(id: string, by: Alt["by"]) {
    const key = `${id}~${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    const number = `1${3 + Math.floor(Math.random() * 7)}${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
    patch(key, () => ({ messages: [], unread: 0, anon: by === "me", alt: { by, number } }));
    return key;
}
// 角色用小号找上门：有没拉黑的旧小号就接着用，都被拉黑了才换新号
function charAltStrike(c: Character, reason: string) {
    const store = read();
    const keys = altKeys(store, c.id, "char");
    let key = keys.find(k => !store[k].blocked);
    if (key) {
        const tail = store[key].messages.slice(-6);
        if (pending.has(key) || (tail.length === 6 && tail.every(m => !m.me))) return; // 对方一直不理就先停
    } else {
        if (keys.length >= MAX_CHAR_ALTS) return;
        key = createAlt(c.id, "char");
    }
    void requestReply(c, true, reason, undefined, key);
}
const newMsg = (me: boolean, text: string): Msg => ({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, me, text, at: Date.now() });

// 缩小到长边 1280 再存，避免原图撑爆本地存储
async function shrink(file: Blob): Promise<string> {
    const img = await createImageBitmap(file);
    const k = Math.min(1, 1280 / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * k);
    canvas.height = Math.round(img.height * k);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.82);
}

// 绑定的世界书：常驻条目 + 最近消息命中关键词的条目
function worldInfo(ids: string[], recent: string) {
    return loadWorldBooks().filter(b => ids.includes(b.id)).flatMap(b => b.entries)
        .filter(e => !e.disable && (e.constant || e.key.split(/[,，]/).some(k => k.trim() && recent.includes(k.trim()))))
        .sort((a, b) => a.insertion_order - b.insertion_order).map(e => e.content).join("\n");
}

// 只读记忆库，不写入；读取失败不影响回复
async function memories(id: string, context: string) {
    try {
        const config = loadMemoryConfig();
        const [core, long] = await Promise.all([retrieveCoreMemoriesForPrompt(id, config), retrieveMemoriesForPrompt(id, context, config)]);
        return [formatCoreMemories(core), formatLongTermMemories(long)].filter(Boolean).join("\n");
    } catch (e) {
        console.warn("[sms] 读取记忆失败", e);
        return "";
    }
}

// 短信总结成长期记忆；开关和间隔按联系人单独设置，force 为手动总结
const summarizing = new Set<string>();
async function summarize(c: Character, user: string, config: Parameters<typeof simpleLLMCallPreferStream>[0], force = false, key = c.id): Promise<string> {
    const thread = read()[key];
    if (masked(thread)) return ""; // 还没掉马的小号不写记忆
    const settings = settingsOf(read()[c.id]);
    const fresh = (thread?.messages.filter(m => !m.retracted && !m.anon && m.at > (thread.summarizedAt ?? 0)) ?? []).slice(-Math.max(200, settings.every)); // 间隔设得比 200 大时也要能攒够
    if (summarizing.has(key)) return "正在总结中";
    if (!fresh.length) return "没有新的短信需要总结";
    if (!force && (!settings.autoSummarize || fresh.length < settings.every)) return "";
    summarizing.add(key);
    try {
        const log = fresh.map(m => `${m.me ? user : c.name}：${m.text}${m.imageDesc ? `（图片内容：${m.imageDesc}）` : ""}`).join("\n");
        const res = await simpleLLMCallPreferStream(config, [{ role: "user", content: `把下面${user}和${c.name}的短信总结成一段简短的记忆，只写发生的事和重要信息，直接输出正文。\n${log}` }], { temperature: 0.3, label: c.name });
        const content = res.content?.trim();
        if (!content || !read()[key]) return res.error || "总结失败";
        const now = new Date().toISOString();
        const text = `（短信）${content}`;
        // 向量召回开着时补上向量，否则记忆超出预算后这条会召回不到
        let embedding: number[] | undefined;
        const embeddingApi = loadMemoryConfig().vectorRecallEnabled ? resolveAuxiliaryApiConfig("embeddingApiConfigId") : null;
        if (embeddingApi && resolveEmbeddingModel(embeddingApi)) {
            try { embedding = (await generateEmbedding(text, embeddingApi)) || undefined; } catch { /* 向量失败不影响入库 */ }
        }
        const timeSpan = `${new Date(fresh[0].at).toISOString()} ~ ${new Date(fresh[fresh.length - 1].at).toISOString()}`;
        await saveMemoryEntry({ id: `sms-${c.id}-${Date.now()}`, characterId: c.id, sourceApp: "chat", type: "long_term", content: text, embedding, importance: 0.8, createdAt: now, updatedAt: now, metadata: { from: "sms", summarizedEvents: fresh.length, timeSpan } });
        patch(key, t => ({ ...t, summarizedAt: fresh[fresh.length - 1].at }));
        // 计入核心记忆的累计条数；核心记忆生成失败不影响这次写入
        incrementCoreMemoryCounter(c.id);
        void maybeRunCoreMemoryPipeline(c.id, c.name).catch(e => console.warn("[sms] 核心记忆更新失败", e));
        return "已写入记忆库";
    } catch (e) {
        console.warn("[sms] 写入记忆失败", e);
        return e instanceof Error ? e.message : "总结失败";
    } finally {
        summarizing.delete(key);
    }
}

function smsConfig(c: Character) {
    const slot = resolveBinding(loadBindingConfig(), c.id, "sms");
    const config = loadApiConfigs().find(a => a.id === slot.apiConfigId);
    return { slot, config };
}

// 拉黑设定，以及聊天软件里最近的对话
function chatContext(c: Character, user: string, limit: number) {
    const session = loadChatSessions().find(s => !s.isGroup && s.contactId === c.id);
    if (!session) return "";
    const { byUser, byCharacter } = getBlockState(session.id);
    const log = limit ? loadChatMessages(session.id)
        .filter(m => (m.role === "user" || m.role === "assistant") && m.content)
        .slice(-limit)
        .map(m => `${m.role === "user" ? user : c.name}：${m.content.slice(0, 200)}`)
        .join("\n") : "";
    const state = byUser
        ? `${user}在聊天软件里把你拉黑了，你只能发短信找对方。按你的性格表现情绪：追问、纠缠、阴阳怪气、连环轰炸、挽回或嘴硬都可以。`
        : byCharacter ? `你在聊天软件里把${user}拉黑了，对方只能发短信来烦你。按你的性格决定冷淡、回怼还是心软。如果决定解除拉黑，单独一行输出 ${UNBLOCK_TAG}。` : "";
    return [state, log && `你们在聊天软件里最近的对话：\n${log}`].filter(Boolean).join("\n");
}

// 中断当前回复（包括还没“看到”的等待阶段）
function stopReply(id: string) {
    aborters.get(id)?.abort();
    aborters.delete(id);
    pending.delete(id);
    waiting.delete(id);
    window.dispatchEvent(new Event(EVENT));
}

async function requestReply(c: Character, initiate = false, occasion = "", retryNote?: string, key = c.id) {
    if (pending.has(key) || read()[key]?.blocked) return;
    let history = read()[key]?.messages ?? [];
    const last = history[history.length - 1];
    if (!initiate && !last?.me) return;
    // 回复跟随最后一条消息的身份；主动发则看当前是否匿名（定时、拉黑轰炸除外）
    const anon = initiate ? !occasion && !!read()[key]?.anon : !!last.anon;
    pending.add(key);
    const abort = new AbortController();
    const { signal } = abort;
    aborters.set(key, abort);
    const delay = !initiate && settingsOf(read()[c.id]).delay;
    if (delay) waiting.add(key);
    patch(key, t => ({ ...t, error: undefined }));
    try {
        const schedule = getCurrentCalendarScheduleForPrompt("character", c.id);
        if (delay) {
            const ms = schedule !== "无" ? 60_000 + Math.random() * 120_000 : 3_000 + Math.random() * 12_000;
            await new Promise(done => setTimeout(done, ms));
            if (signal.aborted) return;
            waiting.delete(key);
            history = read()[key]?.messages ?? []; // 等待期间新发的也一起看
        }
        const now = Date.now();
        if (read()[key]) patch(key, t => ({ ...t, messages: t.messages.map(m => m.me && !m.readAt ? { ...m, readAt: now } : m) }));
        const { slot, config } = smsConfig(c);
        const settings = settingsOf(read()[c.id]);
        if (!config) throw new Error("还没有绑定 API，请到 设置 → 绑定管理 里配置");
        const user = resolveUserIdentity(c.id, "sms")?.name || "用户";
        const alt = read()[key]?.alt;
        const hidden = masked(read()[key]);
        const strangers = altKeys(read(), c.id, "me").length;
        const system = hidden ? `你是${c.name}，你换了一个${user}不认识的新号码（${alt!.number}）给${user}发短信。\n人设：${c.persona}\n按你的性格用这个小号纠缠、试探、撩拨或捣乱，不要自报身份，对方猜到了也可以嘴硬装傻。决定承认身份时，单独一行输出 ${UNMASK_TAG}。\n像真人发短信那样：口语、简短，1到3条，每条单独一行。不要旁白、动作描写和名字前缀。` : anon ? `你是${c.name}，一个匿名号码正在给你发短信。\n人设：${c.persona}\n你不知道对方是谁。按你的性格反应（警惕、好奇、试探、不耐烦都可以），并根据语气和内容里的线索猜对方身份。对方可能是你认识的任何人（包括${user}），也可能是陌生人；没有线索时不要认定是谁，对方公开身份前也不要当成已经确认。\n像真人发短信那样回复：口语、简短，1到3条，每条单独一行。不要旁白、动作描写和名字前缀。` : `你是${c.name}，正在用手机短信和${user}聊天。\n人设：${c.persona}\n像真人发短信那样回复：口语、简短，1到3条，每条单独一行。不要旁白、动作描写和名字前缀。`;
        const chat = anon ? "" : chatContext(c, user, settings.chatLog); // 匿名时不带聊天记录，避免泄露身份
        const recent = history.filter(m => !m.retracted && !!m.anon === anon).slice(-settings.context);
        const world = worldInfo(slot.worldBookIds ?? [], recent.slice(-6).map(m => m.text).join("\n"));
        // 主动发第一条时没有短信可作检索词，用角色名兜底
        const memory = settings.useMemory ? await memories(c.id, recent.slice(-6).map(m => m.text).join("\n") || c.name) : "";
        // 只处理最近几张照片（表情包有名字，不用识图），避免请求过大
        const photos = recent.filter(m => m.image && m.text === "[图片]").slice(-3);
        const visionConfig = resolveVisionConfig();
        // 记忆识图开着时，即使聊天模型能直接看图也留一份文字描述
        const precision = visionPrecision();
        const describer = visionConfig ?? (precision !== "off" && config.enableImageRecognition ? config : null);
        const level = VISION_PRECISION[precision === "off" ? "low" : precision];
        if (describer) {
            for (const m of photos.filter(p => !p.imageDesc)) {
                try {
                    const desc = (await sendLLMRequest(describer, null, [{ role: "user", content: [
                        { type: "text", text: level.prompt },
                        { type: "image_url", image_url: { url: m.image!, detail: level.detail } },
                    ] }], [], undefined, { signal })).trim();
                    if (!desc) continue;
                    m.imageDesc = desc; // 存下来，下次不重复识图
                    patch(key, t => ({ ...t, messages: t.messages.map(x => x.id === m.id ? { ...x, imageDesc: desc } : x) }));
                } catch (e) {
                    console.warn("[sms] 识图失败", e);
                }
            }
        }
        const direct = !visionConfig && config.enableImageRecognition === true;
        const canPhoto = settings.sendPhoto && loadImageGenerationSettings().enabled;
        const extra = [
            alt?.by === "me" && anon && `发件号码是 ${alt.number}。${strangers > 1 ? `你前后收到过 ${strangers} 个陌生号码的短信，可以怀疑是同一个人。` : ""}如果烦到想拉黑这个号码，单独一行输出 ${BLOCK_TAG}。`,
            alt && !anon && !hidden && `这段短信用的是${alt.by === "me" ? user : "你"}的小号，现在双方都知道是谁了。`,
            delay && schedule !== "无" && `你当前的日程：${schedule}`,
            canPhoto && "想给对方看照片时（自拍、眼前的东西等），单独一行写 [照片:画面描述]，偶尔用，一次最多一张。",
        ].filter(Boolean).join("\n");
        const messages: LLMMessage[] = [
            { role: "system", content: [system, anon ? "" : relationPrompt(c.id, user), extra, chat, world && `世界设定：\n${world}`, memory && `${anon ? "你的记忆（可用来对照线索，但不代表发件人是谁）" : "你记得的事"}：\n${memory}`].filter(Boolean).join("\n") },
            ...recent.map((m): LLMMessage => {
                const isPhoto = photos.includes(m);
                let content = !m.me && m.text === "[照片]" ? `[照片:${m.imageDesc}]` : (m.audio ? "（语音）" : "") + (m.subtext ? `（主题：${m.subtext}）` : "") + (m.quote ? `（引用：${m.quote}）` : "") + m.text + (m.reaction ? `（我对这条回应了${m.reaction}）` : "") + (m.attachedSticker ? `（我在这条上贴了贴纸：${m.attachedSticker.name}）` : "");
                if (m.imageDesc && m.me) content += `（图片内容：${m.imageDesc}）`;
                else if (isPhoto && !direct) content += "（系统注：这张图片的内容没有读取到，不要编造）";
                return {
                    role: m.me ? "user" : "assistant",
                    content: isPhoto && direct
                        ? [{ type: "text", text: content }, { type: "image_url", image_url: { url: m.image!, detail: "low" } }]
                        : content,
                };
            }),
            ...(initiate ? [{ role: "user" as const, content: "（系统提示，不是对方发的短信）现在由你主动给对方发短信，不要重复之前发过的话。" + occasion }] : []),
            ...(retryNote ? [{ role: "user" as const, content: retryNote }] : []),
        ];
        // 带图片的请求走支持多模态的通道，纯文字仍走原来的通道
        const res = messages.some(m => Array.isArray(m.content))
            ? { content: await sendLLMRequest(config, null, messages, [], undefined, { signal }), error: undefined }
            : await simpleLLMCallPreferStream(config, messages as { role: string; content: string }[], { label: c.name, signal });
        if (signal.aborted) return;
        let lines = (res.content || "").split("\n").map(s => s.trim()).filter(Boolean);
        if (!lines.length) throw new Error(res.error || "对方没有回复");
        const block = alt?.by === "me" && lines.some(l => l.includes(BLOCK_TAG));
        const unmask = hidden && lines.some(l => l.includes(UNMASK_TAG));
        lines = lines.map(l => l.split(BLOCK_TAG).join("").split(UNMASK_TAG).join("").trim()).filter(Boolean);
        if (anon || hidden) lines = lines.map(l => l.split(UNBLOCK_TAG).join("").trim()).filter(Boolean);
        if (lines.some(l => l.includes(UNBLOCK_TAG))) {
            const session = loadChatSessions().find(s => !s.isGroup && s.contactId === c.id);
            if (session && getBlockState(session.id).byCharacter) setBlock(session.id, "character", false, `${c.name}解除了对你的拉黑`);
            lines = lines.map(l => l.split(UNBLOCK_TAG).join("").trim()).filter(Boolean);
        }
        const PHOTO = /^\[照片[:：](.+)\]$/;
        const replies: Msg[] = [];
        let shot = false;
        for (const line of lines) {
            const desc = line.match(PHOTO)?.[1];
            if (!desc) { replies.push(newMsg(false, line)); continue; }
            if (!canPhoto || shot) continue;
            shot = true;
            try {
                const made = await generateImageFromConfiguredApi({ description: desc, characterId: c.id, useReferenceImage: true, signal });
                if (!made) throw new Error("生图配置不完整");
                replies.push({ ...newMsg(false, "[照片]"), image: await shrink(made.blob), imageDesc: desc });
            } catch (e) {
                console.warn("[sms] 照片生成失败", e);
                replies.push({ ...newMsg(false, "[照片]"), imageDesc: desc });
            }
        }
        if (signal.aborted) return;
        // 会话在等待期间被删除时，不再写回
        if (anon) replies.forEach(r => { r.anon = true; });
        if (read()[key]) patch(key, t => ({ ...t, blocked: block ? "char" : t.blocked, alt: unmask ? { ...t.alt!, revealed: true } : t.alt, messages: [...t.messages, ...replies], unread: openId === key ? 0 : t.unread + replies.length }));
        aborters.delete(key);
        pending.delete(key);
        if (replies.length && read()[key]) playSound("receive");
        // 正在看这个会话且页面在前台时不弹横幅
        const last = replies.at(-1);
        if (last && read()[key] && !read()[key].muted && (openId !== key || document.hidden)) {
            const from = hidden && !unmask ? alt!.number : c.name;
            const avatar = hidden && !unmask ? null : c.avatar || null;
            window.dispatchEvent(new CustomEvent<SmsNoticeDetail>(SMS_NOTICE_EVENT, { detail: { key, title: from, body: last.text, avatar } }));
            sendBrowserNotification(from, { body: last.text.slice(0, 60), icon: avatar || undefined });
        }
        void summarize(c, user, config, false, key);
        window.dispatchEvent(new Event(EVENT));
        // 等待期间又发了新消息：挪到回复之后，接着回
        const fresh = (read()[key]?.messages ?? []).filter(m => m.me && !history.some(h => h.id === m.id));
        if (fresh.length) {
            patch(key, t => ({ ...t, messages: [...t.messages.filter(m => !fresh.some(f => f.id === m.id)), ...fresh] }));
            void requestReply(c, false, "", undefined, key);
        }
    } catch (e) {
        if (signal.aborted) return; // 手动停止不算错误
        aborters.delete(key);
        pending.delete(key);
        waiting.delete(key);
        if (read()[key]) patch(key, t => ({ ...t, error: e instanceof Error ? e.message : String(e) }));
    }
}

const MAX_UNANSWERED = 3; // 用户一直不回时最多主动轰炸几轮

/** 挂在主界面：被用户拉黑的角色会主动发短信 */
export function BlockedSmsScheduler() {
    useEffect(() => {
        const tick = async () => {
            await hydrateKvDb();
            const characters = loadCharacters();
            const at = new Date();
            const today = at.toDateString();
            const minute = at.getHours() * 60 + at.getMinutes();
            const monthDay = `${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
            for (const c of characters) {
                const thread = read()[c.id];
                if (!thread?.settings || pending.has(c.id)) continue;
                const s = settingsOf(thread);
                const session = loadChatSessions().find(x => !x.isGroup && x.contactId === c.id);
                if (session && getBlockState(session.id).byCharacter) continue;
                if (s.alt) {
                    const chatBlocked = session ? getBlockState(session.id).byUser : false;
                    // 被拉黑时几分钟内就来，平时隔 2～8 小时
                    const soon = chatBlocked || Boolean(thread.blocked);
                    const next = Date.now() + (soon ? 1 + Math.random() * 4 : 120 + Math.random() * 360) * 60_000;
                    if (!thread.altAt) patch(c.id, t => ({ ...t, altAt: next }));
                    else if (Date.now() >= thread.altAt) {
                        patch(c.id, t => ({ ...t, altAt: next }));
                        charAltStrike(c, soon ? "你被对方拉黑了，换号继续找上门。" : "");
                    }
                }
                if (thread.blocked) continue;
                // 时间点过后两小时内打开应用仍会补发
                const due = (time: string) => {
                    const [h, m] = time.split(":").map(Number);
                    const late = minute - (h * 60 + m);
                    return Boolean(time) && late >= 0 && late < 120;
                };
                const plans: [string, boolean, string][] = [
                    ["morning", due(s.morning), "现在发一条早安。"],
                    ["night", due(s.night), "现在发一条晚安。"],
                    ["birthday", s.birthday.slice(5) === monthDay, "今天是对方的生日，发短信祝福。"],
                    ["anniversary", s.anniversary.slice(5) === monthDay, `今天是你们的纪念日（起始日期 ${s.anniversary}）。`],
                ];
                const hit = plans.find(([key, ready]) => ready && thread.fired?.[key] !== today);
                if (!hit) continue;
                patch(c.id, t => ({ ...t, fired: { ...t.fired, [hit[0]]: today } }));
                void requestReply(c, true, hit[2]);
            }
            for (const session of loadChatSessions()) {
                const c = !session.isGroup && characters.find(item => item.id === session.contactId);
                if (!c) continue;
                const thread = read()[c.id];
                if (!getBlockState(session.id).byUser) {
                    if (thread?.harassAt) patch(c.id, t => ({ ...t, harassAt: undefined, harassCount: 0 }));
                    continue;
                }
                const count = thread?.harassCount ?? 0;
                if (!thread?.harassAt) patch(c.id, t => ({ ...t, harassAt: Date.now() + 15_000 }));
                else if (Date.now() >= thread.harassAt && count < MAX_UNANSWERED && !pending.has(c.id)) {
                    // 下一轮随机 3～10 分钟后
                    patch(c.id, t => ({ ...t, harassCount: count + 1, harassAt: Date.now() + (3 + Math.random() * 7) * 60_000 }));
                    void requestReply(c, true, " ");
                }
            }
        };
        const timer = window.setInterval(() => void tick(), 10_000);
        return () => window.clearInterval(timer);
    }, []);
    return null;
}

// 对方的号码：TA 的小号用小号号码，其余是角色本人的手机号
const numberOf = (c: Character, t?: Thread) => (t?.alt?.by === "char" ? t.alt.number : c.wechatID ?? "").replace(/^(\d{3})(\d{4})(\d{4})$/, "$1 $2 $3");

const clock = (at: number) => new Date(at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
const L = {
    ja: { edit: "編集", done: "完了", msg: "メッセージ", people: "連絡先", search: "検索", yest: "昨日", pin: "ピン留め", del: "削除", all: "すべて", unread: "未読", home: "ホームに戻る", skin: "中文样式" },
    cn: { edit: "编辑", done: "完成", msg: "信息", people: "联系人", search: "搜索", yest: "昨天", pin: "置顶", del: "删除", all: "所有信息", unread: "未读信息", home: "回到主屏幕", skin: "日本語スタイル" },
};
// 按拼音首字母分组
const letter = (name: string) => {
    if (/^[a-z]/i.test(name)) return name[0].toUpperCase();
    if (!/^[\u4e00-\u9fff]/.test(name)) return "#";
    const marks = "阿八嚓哒妸发旮哈讥咔垃妈拿哦啪期然撒塌挖昔压匝", abc = "ABCDEFGHJKLMNOPQRSTWXYZ";
    let i = marks.length - 1;
    while (i > 0 && name[0].localeCompare(marks[i], "zh-CN-u-co-pinyin") < 0) i--;
    return abc[i];
};
const stamp = (at: number, skin: "ja" | "cn") => {
    const d = new Date(at), diff = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5);
    if (diff === 0) return clock(at);
    if (diff === 1) return L[skin].yest;
    return skin === "ja" ? `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}` : `${d.getMonth() + 1}/${d.getDate()}`;
};
const day = (at: number) => new Date(at).toDateString() === new Date().toDateString() ? "今天" : new Date(at).toLocaleDateString("zh-CN", { month: "long", day: "numeric" });

function Avatar({ c, size }: { c: Character; size: number }) {
    return <span className="sms-avatar" style={{ width: size, height: size, fontSize: size * 0.42 }}>{c.avatar ? <img src={c.avatar} alt="" /> : c.name.slice(0, 1)}</span>;
}

export function SmsApp({ onClose }: { onClose: () => void }) {
    const [ready, setReady] = useState(false);
    const [, setTick] = useState(0);
    const [active, setActive] = useState<Character | null>(null);
    const [altKey, setAltKey] = useState<string | null>(null);
    const [tab, setTab] = useState<"msg" | "people">("msg");
    const [menu, setMenu] = useState(false);
    const [skin, setSkin] = useState<"ja" | "cn" | "orig">("ja");
    const lang = skin === "cn" ? "cn" : "ja";
    const pickSkin = (v: "ja" | "cn" | "orig") => { setSkin(v); kvSet("sms-skin", v); setMenu(false); };
    const [info, setInfo] = useState<"data" | "photo" | null>(null);
    const [onlyUnread, setOnlyUnread] = useState(false);
    const [selected, setSelected] = useState<string[] | null>(null);
    const [query, setQuery] = useState<string | null>(null);
    const [draft, setDraft] = useState("");
    const [menuId, setMenuId] = useState<string | null>(null);
    const [retryTargetId, setRetryTargetId] = useState<string | null>(null);
    const [forwarding, setForwarding] = useState<string[] | null>(null);
    const [picked, setPicked] = useState<string[] | null>(null);
    const [quote, setQuote] = useState<string | null>(null);
    const [editing, setEditing] = useState<string | null>(null);
    const [selecting, setSelecting] = useState<string | null>(null);
    const [translations, setTranslations] = useState<Record<string, string>>({});
    const press = useRef<number | undefined>(undefined);
    const [panel, setPanel] = useState<"plus" | "emoji" | "sticker" | null>(null);
    const [subject, setSubject] = useState("");
    const [showSettings, setShowSettings] = useState(false);
    const input = useRef<HTMLTextAreaElement>(null);
    const pressAt = useRef({ x: 0, y: 0 });
    const photo = useRef<HTMLInputElement>(null);
    const camera = useRef<HTMLInputElement>(null);
    const wall = useRef<HTMLInputElement>(null);
    const bottom = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const refresh = () => setTick(n => n + 1);
        window.addEventListener(EVENT, refresh);
        void hydrateKvDb().then(() => { setSkin((kvGet("sms-skin") as "ja" | "cn" | "orig" | null) || "ja"); setReady(true); });
        return () => { window.removeEventListener(EVENT, refresh); openId = null; };
    }, []);

    // 从通知横幅点进来：直接打开对应会话
    useEffect(() => {
        if (!ready) return;
        const consume = () => {
            const k = openRequest;
            openRequest = null;
            const c = k && loadCharacters().find(x => x.id === k.split("~")[0]);
            if (k && c && read()[k]) open(c, k);
        };
        consume();
        window.addEventListener(OPEN_EVENT, consume);
        return () => window.removeEventListener(OPEN_EVENT, consume);
    }, [ready]);

    const store = ready ? read() : {};
    const key = altKey ?? active?.id ?? "";
    const thread = active ? store[key] : undefined;
    const count = thread?.messages.length ?? 0;
    const busy = active ? pending.has(key) : false;
    const typing = busy && !waiting.has(key);
    const title = (c: Character, t?: Thread) => !t?.alt ? c.name : masked(t) ? t.alt.number : t.alt.by === "char" ? `${c.name}的小号` : `${c.name}（我的小号 ${t.alt.number.slice(-4)}）`;
    const reply = (c: Character, initiate = false, retryNote?: string) => void requestReply(c, initiate, "", retryNote, key);
    const [viewing, setViewing] = useState<string | null>(null);
    // 只滚消息列表本身：scrollIntoView 会连外层容器和整页一起滚，顶栏被顶出屏幕、底部露白
    useEffect(() => { const list = bottom.current?.parentElement; if (list) list.scrollTop = list.scrollHeight; }, [key, count, typing]);

    const open = (c: Character, k = c.id) => {
        openId = k;
        setActive(c); setAltKey(k === c.id ? null : k);
        setDraft(drafts.get(k) ?? ""); setQuote(null); setEditing(null); setPicked(null); setMenuId(null); setPanel(null); setSubject(""); setShowSettings(false); setSelecting(null);
        if (read()[k]?.unread) patch(k, t => ({ ...t, unread: 0 }));
    };
    const holdVoice = useWechatHoldVoice({
        enabled: !!active && !draft && !editing && !thread?.blocked,
        characterId: active?.id,
        host: ".sms .chat-room-wrapper",
        onSendVoice: (text, audio) => {
            if (!active) return false;
            patch(key, t => ({ ...t, error: undefined, harassCount: 0, messages: [...t.messages, { ...newMsg(true, text), audio, anon: t.anon }] }));
            playSound("send");
            return true;
        },
        onUseText: setDraft,
        onToast: message => window.alert(message),
    });
    const send = () => {
        const text = draft.trim();
        if (!active || !text) return;
        if (editing) {
            patch(key, t => ({ ...t, messages: t.messages.map(m => m.id === editing ? { ...m, text } : m) }));
        } else {
            patch(key, t => ({ ...t, error: undefined, messages: [...t.messages, { ...newMsg(true, text), anon: t.anon, quote: quote ?? undefined, subtext: subject.trim() || undefined }] }));
            patch(key, t => ({ ...t, harassCount: 0 }));
            playSound("send");
        }
        if (!editing) { setSubject(""); drafts.delete(key); }
        setDraft(""); setQuote(null); setEditing(null); setPanel(null);
    };
    // 和聊天室的气泡按钮一致：有字就发送，没字就让对方主动发
    const trigger = () => {
        // 有字先发出去，再让对方回复；最后一条是对方的就当作让对方主动发
        const text = draft.trim();
        const mine = !!text || !!thread?.messages.at(-1)?.me;
        if (text) send();
        if (active && !editing) reply(active, !mine);
        setPanel(null);
    };
    useEffect(() => {
        const box = input.current;
        if (!box) return;
        box.style.height = "auto";
        if (draft) box.style.height = `${Math.min(box.scrollHeight, 120)}px`;
    }, [draft]);
    const sendSticker = (name: string, url?: string) => {
        if (!active || !url) return;
        patch(key, t => ({ ...t, error: undefined, harassCount: 0, messages: [...t.messages, { ...newMsg(true, `[表情包：${name}]`), image: url, anon: t.anon }] }));
        playSound("send");
        setPanel(null);
    };
    // 转发到聊天室：撤回的和匿名期间的短信不带（避免泄露匿名身份）
    const forwardable = (ids: string[]) => (active ? read()[key]?.messages ?? [] : []).filter(m => ids.includes(m.id) && !m.retracted && !m.anon);
    const startForward = (ids: string[]) => {
        if (!forwardable(ids).length) { window.alert("匿名期间的短信不能转发"); return; }
        setForwarding(ids);
    };
    const forwardTo = (sessionId: string) => {
        if (!active || !forwarding) return;
        const list = forwardable(forwarding);
        setForwarding(null);
        setPicked(null);
        if (!list.length) return;
        const user = resolveUserIdentity(active.id, "sms")?.name || "用户";
        const other = masked(read()[key]) ? read()[key].alt!.number : active.name;
        const items = list.map(m => ({
            name: m.me ? user : other,
            text: m.image ? `${m.text}${m.imageDesc ? `（图片内容：${m.imageDesc}）` : ""}` : m.text === "[照片]" && m.imageDesc ? `[照片:${m.imageDesc}]` : m.text,
        }));
        const title = `${user}和${other}的短信`;
        pushChatMessage({
            sessionId,
            role: "user",
            content: `[转发的聊天记录：${title}]\n${items.map(i => `${i.name}：${i.text}`).join("\n")}`,
            mediaType: "chat_record",
            mediaData: { recordTitle: title, recordItems: items },
        });
        window.alert("已转发到聊天室");
    };
    const summarizeNow = async (c: Character) => {
        const { config } = smsConfig(c);
        if (!config) return "还没有绑定 API，请到 设置 → 绑定管理 里配置";
        return summarize(c, resolveUserIdentity(c.id, "sms")?.name || "用户", config, true);
    };
    const edit = (fn: (list: Msg[]) => Msg[]) => { if (active) patch(key, t => ({ ...t, error: undefined, messages: fn(t.messages) })); };
    const update = (id: string, change: Partial<Msg>) => edit(l => l.map(m => m.id === id ? { ...m, ...change } : m));
    const retryFrom = (id: string, reason = "") => {
        if (!active || pending.has(key)) return;
        const list = thread?.messages ?? [];
        const rest = list.slice(list.findIndex(m => m.id === id));
        const nextMine = rest.findIndex(m => m.me);
        const retryNote = buildRetryNote(reason, rest.slice(0, nextMine === -1 ? rest.length : nextMine).map(m => m.text));
        edit(l => { const head = l.slice(0, l.findIndex(m => m.id === id)); while (head.length && !head[head.length - 1].me) head.pop(); return head; });
        reply(active, false, retryNote);
    };
    const startPress = (id: string, e: React.TouchEvent) => {
        pressAt.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        clearTimeout(press.current);
        press.current = window.setTimeout(() => setMenuId(id), 450);
    };
    // 手指轻微抖动不算滑动
    const movePress = (e: React.TouchEvent) => { if (Math.abs(e.touches[0].clientX - pressAt.current.x) > 10 || Math.abs(e.touches[0].clientY - pressAt.current.y) > 10) stopPress(); };
    const stopPress = () => clearTimeout(press.current);
    const asChat = (m: Msg) => ({ id: m.id, role: m.me ? "user" : "assistant", content: m.text, reaction: m.reaction, attachedSticker: m.attachedSticker }) as ChatMessage;
    const menuMsg = thread?.messages.find(m => m.id === menuId);

    const pick = async (input: HTMLInputElement, asWall: boolean) => {
        const file = input.files?.[0], c = active, k = key;
        input.value = "";
        if (!file || !c) return;
        const url = await shrink(file);
        if (asWall) patch(k, t => ({ ...t, background: url }));
        else {
            patch(k, t => ({ ...t, error: undefined, messages: [...t.messages, { ...newMsg(true, "[图片]"), image: url, anon: t.anon }] }));
            playSound("send");
        }
    };

    const toggleAnon = () => {
        if (!active) return;
        stopReply(key);
        patch(key, t => ({ ...t, anon: !t.anon, error: undefined }));
        setQuote(null); // 引用可能带出实名内容
        setPanel(null);
    };
    const reveal = () => {
        if (!active) return;
        const c = active, k = key;
        const name = resolveUserIdentity(c.id, "sms")?.name || "用户";
        stopReply(k);
        const sent = read()[k]?.messages.some(m => m.anon && m.me);
        patch(k, t => ({
            ...t, anon: false, error: undefined,
            messages: sent ? [...t.messages.map(m => ({ ...m, anon: undefined })), newMsg(true, `其实刚才${t.alt ? "用小号" : "匿名"}给你发短信的是我，${name}。`)] : t.messages,
        }));
        if (sent) void requestReply(c, false, "", undefined, k);
    };

    const openAlt = () => { if (active) open(active, createAlt(active.id, "me")); };
    const toggleBlock = () => {
        if (!active) return;
        stopReply(key);
        patch(key, t => ({ ...t, blocked: t.blocked === "me" ? undefined : "me" }));
        // 拉黑后让角色很快换号找上门（需在设置里开启）
        if (thread?.blocked !== "me" && settingsOf(read()[active.id]).alt) patch(active.id, t => ({ ...t, altAt: Date.now() + (20 + Math.random() * 60) * 1000 }));
        setPanel(null);
    };
    const accuse = () => {
        if (!active) return;
        patch(key, t => ({ ...t, error: undefined, messages: [...t.messages, newMsg(true, "别装了，我知道你是谁。")] }));
        playSound("send");
        reply(active);
    };

    const dial = (type: "voice" | "video") => {
        if (!active) return;
        const t = read()[key];
        if (t?.anon) { window.alert("匿名中打电话会暴露身份，请先公开身份或结束匿名"); return; }
        if (t?.blocked) { window.alert(t.blocked === "me" ? "你已拉黑这个号码，解除后才能拨打" : "无法接通：对方拉黑了这个号码"); return; }
        const session = createOrGetSession(active.id);
        if (getBlockState(session.id).blocked) { window.alert("无法接通：聊天软件里处于拉黑状态，暂时不能通话"); return; }
        // 陌生小号一打通就知道是谁了
        if (masked(t)) patch(key, x => ({ ...x, alt: { ...x.alt!, revealed: true } }));
        setPanel(null);
        input.current?.blur();
        startSmsCall({ type, session, character: active });
    };

    const enterToSend = ready && loadChatAppSettings().enterToSendEnabled === true;
    const q = (query ?? "").trim().toLowerCase();
    const characters = ready ? loadCharacters() : [];
    const rows = tab === "people"
        ? characters.map(c => ({ c, k: c.id, t: store[c.id] }))
        : Object.entries(store).flatMap(([k, t]) => {
            const c = characters.find(x => x.id === k.split("~")[0]);
            // 只改过设置、从没发过短信的主号不占位
            return c && (t.messages.length || t.alt || t.error) && (!onlyUnread || t.unread) ? [{ c, k, t }] : [];
        });
    const unreadTotal = ready ? smsUnreadTotal(characters.map(c => c.id)) : 0;
    const list = rows
        .filter(({ c, t }) => !q || title(c, t).toLowerCase().includes(q) || t?.messages.some(m => m.text.toLowerCase().includes(q)))
        .sort((a, b) => (b.t?.messages.at(-1)?.at ?? 0) - (a.t?.messages.at(-1)?.at ?? 0));

    return (
        <div className={`sms sms-${skin}${active && !count && skin !== "orig" ? " sms-new" : ""}${!active && tab === "people" ? " sms-sheet" : ""}`} onClick={e => { if (e.target === e.currentTarget && active && !count && skin !== "orig") { openId = null; setActive(null); setAltKey(null); setPanel(null); setTab("msg"); } }}>
            <style>{skin === "orig" ? CSS : CSS + NEW_CSS}</style>
            {active ? (
                <div className="chat-app absolute inset-0 flex flex-col overflow-hidden">
                    <div className="chat-room-layer absolute inset-0">
                        <div className="chat-room-wrapper chat-classic page-shell inset-0 flex flex-col" style={thread?.background ? { backgroundImage: `url(${thread.background})`, backgroundSize: "cover", backgroundPosition: "center" } : undefined}>
                            {!count && skin !== "orig" ? <div className="sms-newhead">
                                <div><b>{skin === "ja" ? "新規メッセージ" : "新信息"}</b><button className="sms-glass sms-round" aria-label="关闭" onClick={() => { openId = null; setActive(null); setAltKey(null); setPanel(null); setTab("msg"); }}><X /></button></div>
                                <button className="sms-glass sms-to" onClick={() => setInfo("data")}>{skin === "ja" ? "宛先" : "收件人"}：<span>{title(active, thread)}</span></button>
                                <p>iMessage</p>
                            </div> : <header className="page-header chat-room-main-pane">
                                <div className="page-header-safe-area" />
                                <div className="page-header-content">
                                    <button className="page-back-btn" type="button" aria-label="返回" onClick={() => { openId = null; setActive(null); setAltKey(null); }}><ChevronLeft size={24} strokeWidth={1.5} /></button>
                                    <span className="page-title" role="button" onClick={() => { if (skin !== "orig") setInfo("data"); }}>
                                        <span className="chat-classic-avatar">{masked(thread) ? <span className="sms-avatar" style={{ width: 56, height: 56, fontSize: 24 }}>?</span> : active.avatar ? <img src={active.avatar} alt="" /> : <Avatar c={active} size={56} />}</span>
                                        <span className="chat-classic-name">{typing ? <>对方正在输入<span className="chat-typing-dots"><i /><i /><i /></span></> : title(active, thread)}</span>
                                        {!masked(thread) && <small className="sms-number">{numberOf(active, thread)}</small>}
                                    </span>
                                    <span className="page-header-right"><button className="page-back-btn" type="button" aria-label="拨打电话" onClick={() => dial("voice")}><Phone size={20} strokeWidth={1.5} /></button><button className="page-back-btn" type="button" aria-label="短信设置" onClick={() => setShowSettings(true)}><Brain size={21} strokeWidth={1.5} /></button></span>
                                </div>
                            </header>}
                            <div className="page-body chat-room-main-pane flex flex-col gap-4">
                                {thread?.messages.map((m, i, all) => {
                                    const prev = all[i - 1], next = all[i + 1];
                                    const gap = !prev || m.at - prev.at > 15 * 60000;
                                    const tail = !next || next.me !== m.me || next.at - m.at > 15 * 60000;
                                    const role = m.me ? "user" : "assistant";
                                    return (
                                        <div key={m.id}>
                                            {gap && <p className="sms-note">{day(m.at)} {clock(m.at)}</p>}
                                            {m.retracted ? <p className="sms-note">你撤回了一条消息</p> : (
                                                <div className="chat-msg-wrapper" data-role={role} {...(tail ? { "data-tail": "" } : {})} {...(prev?.me === m.me && !gap ? { "data-consecutive": "" } : {})}>
                                                    {picked && <input type="checkbox" checked={picked.includes(m.id)} onChange={() => setPicked(picked.includes(m.id) ? picked.filter(x => x !== m.id) : [...picked, m.id])} />}
                                                    <div className={`sms-col ${m.me ? "me" : ""}`}>
                                                        {m.quote && <small className="sms-quote">{m.quote}</small>}
                                                        <div className={`${m.image ? "chat-bubble-media " : ""}chat-bubble-role-${role} py-2 px-3 rounded-md break-words relative cursor-pointer select-none`} data-msg-id={m.id}
                                                            onTouchStart={e => startPress(m.id, e)} onTouchEnd={stopPress} onTouchMove={movePress} onTouchCancel={stopPress}
                                                            onContextMenu={e => { e.preventDefault(); stopPress(); setMenuId(m.id); }}>
                                                            {m.anon && m.me && <small className="sms-anon-tag">匿名</small>}
                                                            {m.subtext && <strong className="chat-classic-subtext">{m.subtext}</strong>}
                                                            {m.image ? <img className="sms-photo" src={m.image} alt="图片" onClick={() => { if (!picked && !menuId) setViewing(m.image!); }} /> : !m.me && m.text === "[照片]" && m.imageDesc ? (
    <figure style={{ margin: 0, width: 200, maxWidth: "100%", borderRadius: 10, overflow: "hidden", border: "1px solid rgba(128,128,128,.3)" }}>
        <div style={{ display: "flex", justifyContent: "center", alignItems: "center", height: 80, background: "rgba(128,128,128,.15)" }}><ImageIcon size={28} aria-hidden /></div>
        <figcaption style={{ padding: "8px 10px" }}><span className="whitespace-pre-wrap">{m.imageDesc}</span><small style={{ display: "block", marginTop: 4, opacity: 0.6 }}>照片没发出来</small></figcaption>
    </figure>
) : m.audio ? <><audio controls src={m.audio} style={{ display: "block", width: 210, maxWidth: "100%" }} /><span className="whitespace-pre-wrap">{m.text}</span></> : <span className="whitespace-pre-wrap">{m.text}</span>}
                                                            <MessageDecor message={asChat(m)} />
                                                        </div>
                                                        {translations[m.id] && <small className="sms-quote">{translations[m.id]}</small>}
                                                    </div>
                                                </div>
                                            )}
                                            {!next && m.me && !m.retracted && !thread.error && <p className="sms-note sms-sent">{thread.blocked === "char" && !m.readAt ? "未送达（对方已拉黑这个号码）" : m.readAt ? "已读" : "已送达"}</p>}
                                        </div>
                                    );
                                })}
                                {thread?.error && !typing && <button className="sms-error" onClick={() => reply(active, !thread.messages.at(-1)?.me)}>{thread.error}。点按重试</button>}
                                {thread?.blocked && <p className="sms-note">{thread.blocked === "me" ? "你已拉黑这个号码" : "对方拉黑了这个号码，换个小号试试"}</p>}
                                <div ref={bottom} />
                            </div>
                            <div className="chat-input-bar chat-room-main-pane flex flex-col">
                                {masked(thread) && !thread?.blocked && <div className="sms-note">陌生号码 · <button type="button" className="sms-anon" onClick={accuse}>拆穿TA</button> · <button type="button" className="sms-anon" onClick={toggleBlock}>拉黑</button></div>}
                                {thread?.anon && <div className="sms-note">匿名中 · <button type="button" className="sms-anon" onClick={reveal}>公开身份</button>{!thread.alt && <> · <button type="button" className="sms-anon" onClick={toggleAnon}>保密退出</button></>}</div>}
                                {(quote || editing) && <button className="sms-note" onClick={() => { setQuote(null); if (editing) setDraft(""); setEditing(null); }}>{editing ? "正在编辑" : `引用：${quote}`} ✕</button>}
                                {picked ? (
                                    <div className="sms-bar">
                                        <button onClick={() => setPicked(null)}>取消</button>
                                        <button disabled={!picked.length} onClick={() => startForward(picked)}>转发（{picked.length}）</button>
                                        <button disabled={!picked.length} onClick={() => { edit(l => l.filter(m => !picked.includes(m.id))); setPicked(null); }}>删除（{picked.length}）</button>
                                    </div>
                                ) : (
                                    <>
                                        <div className="chat-classic-row">
                                            <button type="button" className="chat-classic-plus" aria-label="功能面板" aria-expanded={panel === "plus"} onClick={() => setPanel(panel === "plus" ? null : "plus")}><Plus size={24} strokeWidth={1.7} /></button>
                                            <input ref={photo} type="file" accept="image/*" hidden onChange={e => void pick(e.target, false)} />
                                            <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={e => void pick(e.target, false)} />
                                            <input ref={wall} type="file" accept="image/*" hidden onChange={e => void pick(e.target, true)} />
                                            <div className="chat-classic-box">
                                                <input className="chat-classic-subject" value={subject} onChange={e => setSubject(e.target.value)} placeholder="主题" aria-label="主题（潜台词）" />
                                                <div className="chat-classic-line">
                                                    <textarea ref={input} rows={1} className="chat-input-textarea" value={draft} placeholder="iMessage 信息"
                                                        onChange={e => { setDraft(e.target.value); if (active && !editing) drafts.set(key, e.target.value); }}
                                                        onFocus={() => setPanel(null)}
                                                        onKeyDown={e => { if (shouldSendChatInputOnEnter(e, enterToSend)) { e.preventDefault(); send(); } }}
                                                        enterKeyHint={enterToSend ? "send" : "enter"}
                                                        {...holdVoice.inputProps} />
                                                    {holdVoice.overlay}
                                                    <div className="chat-input-actions">
                                                        {busy && !draft.trim()
                                                            ? <button type="button" className="ui-bare-btn chat-classic-send" aria-label="停止本轮生成" onClick={() => stopReply(key)}><svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true"><rect width="14" height="14" rx="3" /></svg></button>
                                                            : <button type="button" className="ui-bare-btn chat-classic-send" aria-label="发送" disabled={!draft.trim()} onPointerDown={e => e.preventDefault()} onClick={send}><ArrowUp size={20} strokeWidth={2.6} /></button>}
                                                        <button type="button" className="ui-bare-btn" aria-label="让对方回复" title="让对方回复" disabled={busy} onClick={trigger}>
                                                            <svg width="23" height="23" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                                                <path d="M12 2a3.5 3.5 0 0 0-3.500 3.5v6a3.5 3.5 0 0 0 7 0v-6A3.5 3.5 0 0 0 12 2zM5 10.5a1 1 0 0 1 2 0 5 5 0 0 0 10 0 1 1 0 0 1 2 0 7 7 0 0 1-6 6.93V20h3a1 1 0 0 1 0 2H8a1 1 0 0 1 0-2h3v-2.57a7 7 0 0 1-6-6.93z" />
                                                            </svg>
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                        {panel === "plus" && !count && skin !== "orig" && <div className="sms-glass sms-picker">
                                            <i onClick={() => setPanel(null)} />
                                            <ImageIcon size={44} />
                                            <p>从相册选择照片</p>
                                            <button onClick={() => { setPanel(null); photo.current?.click(); }}>打开系统相册</button>
                                        </div>}
                                        {panel === "plus" && (count > 0 || skin === "orig") && <>
                                            <div className="chat-classic-shade" onClick={() => setPanel(null)} />
                                            <div className="cc-vmenu">
                                                {([
                                                    ...(thread?.alt ? [] : [[thread?.anon ? "结束匿名" : "匿名发送", <VenetianMask key="a" />, toggleAnon] as const]),
                                                    ["开小号", <SquarePen key="n" />, openAlt],
                                                    ...(thread?.alt?.by === "me" ? [] : [[thread?.blocked === "me" ? "解除拉黑" : "拉黑号码", <Ban key="k" />, toggleBlock] as const]),
                                                    ["语音通话", <Phone key="t" />, () => dial("voice")],
                                                    ["视频通话", <Video key="v" />, () => dial("video")],
                                                    ["照片", <ImageIcon key="i" />, () => { setPanel(null); photo.current?.click(); }],
                                                    ["相机", <Camera key="c" />, () => { setPanel(null); camera.current?.click(); }],
                                                    ["表情", <Smile key="s" />, () => setPanel("emoji")],
                                                    ["表情包", <StickerIcon key="p" />, () => setPanel("sticker")],
                                                    ["聊天背景", <Wallpaper key="w" />, () => { setPanel(null); wall.current?.click(); }],
                                                    ...(thread?.background ? [["移除背景", <X key="x" />, () => { setPanel(null); patch(active.id, t => ({ ...t, background: undefined })); }] as const] : []),
                                                    ["短信记忆", <Brain key="b" />, () => { setPanel(null); setShowSettings(true); }],
                                                ] as const).map(([label, icon, run]) => (
                                                    <div key={label} role="button" className="cc-vmenu-item flex flex-col items-center gap-1.5 cursor-pointer" onClick={run}><div className="cc-vmenu-icon">{icon}</div><span className="ts-11">{label}</span></div>
                                                ))}
                                            </div>
                                        </>}
                                        {panel === "emoji" && <EmojiPanel onSelect={emoji => setDraft(d => d + emoji)} />}
                                        {panel === "sticker" && <StickerPanel characterIds={[active.id]} onSend={sendSticker} />}
                                    </>
                                )}
                            </div>
                            {/* 长按菜单放在聊天样式容器里，复制出来的气泡才能保持原样 */}
                            {menuMsg && (
                                <IosMessageMenu message={asChat(menuMsg)} messageId={menuMsg.id} characterIds={[active.id]} onClose={() => setMenuId(null)}
                                    onCopy={() => { void navigator.clipboard?.writeText(menuMsg.text); setMenuId(null); }}
                                    onTranslate={() => {
                                        const { id, text } = menuMsg;
                                        setTranslations(t => ({ ...t, [id]: "翻译中…" }));
                                        void translateReasoningText(text).then(r => setTranslations(t => ({ ...t, [id]: r.content || r.error || "翻译失败" })));
                                    }}
                                    onSelectText={() => setSelecting(menuMsg.text)}
                                    onReact={reaction => update(menuMsg.id, { reaction })}
                                    onSticker={attachedSticker => update(menuMsg.id, { attachedSticker })}
                                    more={[
                                        { label: "引用", onClick: () => setQuote(menuMsg.text) },
                                        { label: "编辑", onClick: () => { setEditing(menuMsg.id); setDraft(menuMsg.text); } },
                                        { label: "多选", onClick: () => setPicked([menuMsg.id]) },
                                        { label: "转发", onClick: () => startForward([menuMsg.id]) },
                                        menuMsg.me
                                            ? { label: "撤回消息", onClick: () => update(menuMsg.id, { retracted: true }) }
                                            : { label: "重试以下", danger: true, onClick: () => setRetryTargetId(menuMsg.id) },
                                        { label: "删除", danger: true, onClick: () => edit(l => l.filter(m => m.id !== menuMsg.id)) },
                                        { label: "删除以下", danger: true, onClick: () => edit(l => l.slice(0, l.findIndex(m => m.id === menuMsg.id))) },
                                    ].map(x => ({ ...x, onClick: () => { x.onClick(); setMenuId(null); } }))} />
                            )}
                        </div>
                    </div>
                    <SessionCustomCSS css={kvGet("chat-app-custom-css") || ""} scope=".chat-app" />
                    {retryTargetId && <RetryNoteDialog onCancel={() => setRetryTargetId(null)} onConfirm={reason => { setRetryTargetId(null); retryFrom(retryTargetId, reason); }} />}
                    {forwarding && <ForwardSheet onPick={forwardTo} onClose={() => setForwarding(null)} />}
                    {info && (() => {
                        const flip = (f: "muted" | "shared") => patch(key, t => ({ ...t, [f]: !t[f] }));
                        const back = (find = false) => { setInfo(null); if (find) { openId = null; setActive(null); setAltKey(null); setTab("msg"); } };
                        const pics = thread?.messages.filter(m => m.image) ?? [];
                        const card = (label: string, on: boolean | undefined, f: "muted" | "shared") => <button className="sms-line" role="switch" aria-checked={!!on} onClick={() => flip(f)}>{label}<i className={on ? "sms-switch on" : "sms-switch"} /></button>;
                        return <div className="sms-info">
                            <div className="sms-info-body">
                                <button className="sms-glass sms-round sms-info-back" aria-label="返回" onClick={() => back()}><ChevronLeft /></button>
                                <button className="sms-glass sms-pill sms-info-edit" onClick={() => { setInfo(null); setShowSettings(true); }}>{L[lang].edit}</button>
                                {masked(thread) ? <span className="sms-avatar" style={{ width: 80, height: 80, fontSize: 32 }}>?</span> : <Avatar c={active} size={80} />}
                                <h2>{title(active, thread)}</h2>
                                <div className="sms-actions">
                                    <button aria-label="语音通话" onClick={() => { setInfo(null); dial("voice"); }}><Phone size={20} fill="currentColor" /></button>
                                    <button aria-label="视频通话" onClick={() => { setInfo(null); dial("video"); }}><Video size={22} fill="currentColor" /></button>
                                    <button aria-label="邮件" disabled><Mail size={22} /></button>
                                </div>
                                <div className="sms-seg">{(["data", "photo"] as const).map(v => <button key={v} className={info === v ? "sms-glass" : ""} onClick={() => setInfo(v)}>{v === "data" ? "资料" : "照片"}</button>)}</div>
                                {info === "photo" ? <div className="sms-grid">{pics.map(m => <img key={m.id} src={m.image} alt="照片" onClick={() => setViewing(m.image!)} />)}{!pics.length && <p>还没有照片</p>}</div> : <>
                                    <div className="sms-card"><button className="sms-line sms-tel" onClick={() => { setInfo(null); dial("voice"); }}><span><small>电话</small>{masked(thread) ? thread!.alt!.number : numberOf(active, thread) || "未设置"}</span><Phone size={18} fill="currentColor" /></button></div>
                                    <div className="sms-card">{card("隐藏提醒", thread?.muted, "muted")}{card("在“与你共享”中显示", thread?.shared, "shared")}</div>
                                    <div className="sms-card"><button className="sms-line sms-blue" onClick={() => { back(true); setTab("people"); }}>在“通讯录”中显示</button></div>
                                    <div className="sms-card"><button className="sms-line sms-red" onClick={toggleBlock}>{thread?.blocked === "me" ? "解除屏蔽联系人" : "屏蔽联系人"}</button></div>
                                    <p className="sms-foot">此对话未加密。<span>进一步了解…</span></p>
                                </>}
                            </div>
                            <nav className="sms-nav">
                                <button className="sms-glass sms-find" onClick={() => back(true)}><Search size={20} />{L[lang].search}</button>
                                <button className="sms-glass sms-round sms-compose" aria-label="新信息" onClick={() => { back(true); setTab("people"); }}><MessageSquarePlus size={22} /></button>
                            </nav>
                        </div>;
                    })()}
                    {showSettings && (
                        <SmsSettingsPage characterId={active.id} name={title(active, thread)} settings={settingsOf(store[active.id])}
                            onChange={change => patch(active.id, t => ({ ...t, settings: { ...t.settings, ...change } }))}
                            onSummarize={() => summarizeNow(active)} onClose={() => setShowSettings(false)} />
                    )}
                    {viewing && <div className="sms-viewer" onClick={() => setViewing(null)}>
                        <img src={viewing} alt="大图" />
                        <a href={viewing} download="photo.jpg" onClick={e => e.stopPropagation()}>保存图片</a>
                    </div>}
                    {selecting !== null && <div className="sms-select" onClick={() => setSelecting(null)}><textarea readOnly value={selecting} onClick={e => e.stopPropagation()} /></div>}
                </div>
            ) : (
                <>
                    {skin === "orig" ? <>
                    <header className="sms-list-head">
                        <button className="sms-glass sms-round" aria-label="回到主屏幕" onClick={onClose}><ChevronLeft /></button>
                        <span style={{ flex: 1 }} />
                        {tab === "msg" && <>
                            <button className="sms-glass sms-pill" onClick={() => setSelected(selected ? null : [])}>{selected ? "完成" : "选择"}</button>
                            <button className="sms-glass sms-round" aria-label="筛选" onClick={() => setMenu(!menu)}><ListFilter size={20} /></button>
                        </>}
                        <button className="sms-glass sms-round" aria-label="新信息" onClick={() => { setTab("people"); setSelected(null); }}><SquarePen size={20} /></button>
                    </header>
                    {menu && <div className="sms-veil" onClick={() => setMenu(false)}>
                        <div className="sms-glass sms-menu">
                            <span>筛选：</span>
                            {[false, true].map(v => <button key={String(v)} onClick={() => setOnlyUnread(v)}><i>{onlyUnread === v && <Check size={18} />}</i>{v ? "未读信息" : "所有信息"}</button>)}
                            {([["orig", "原样式"], ["ja", "日本語スタイル"], ["cn", "中文样式"]] as const).map(([v, name]) => <button key={v} onClick={() => pickSkin(v)}><i>{skin === v && <Check size={18} />}</i>{name}</button>)}
                        </div>
                    </div>}
                    <div className="sms-scroll">
                        <h1>{tab === "msg" ? "信息" : "联系人"}</h1>
                        {query !== null && <input autoFocus className="sms-search" placeholder="搜索" value={query} onChange={e => setQuery(e.target.value)} />}
                        {list.map(({ c, k, t }) => {
                            const last = t?.messages.at(-1);
                            const on = selected?.includes(k);
                            return (
                                <button key={k} className="sms-row" onClick={() => selected ? setSelected(on ? selected.filter(x => x !== k) : [...selected, k]) : open(c, k)}>
                                    {selected ? <i className={`sms-check${on ? " on" : ""}`}>{on && <Check size={14} />}</i> : <i className={`sms-dot${t?.unread ? " on" : ""}`} />}
                                    {masked(t) ? <span className="sms-avatar" style={{ width: 48, height: 48, fontSize: 20 }}>?</span> : <Avatar c={c} size={48} />}
                                    <span className="sms-text">
                                        <span><b>{title(c, t)}</b>{last && <time>{day(last.at) === "今天" ? clock(last.at) : day(last.at)}</time>}</span>
                                        {!masked(t) && <small className="sms-number">{numberOf(c, t)}</small>}
                                        <span><em>{pending.has(k) ? "正在输入…" : drafts.get(k)?.trim() ? `[草稿] ${drafts.get(k)}` : last?.text ?? "发送第一条信息"}</em>{t?.unread ? <strong className="sms-badge">{t.unread > 99 ? "99+" : t.unread}</strong> : null}</span>
                                    </span>
                                </button>
                            );
                        })}
                        {ready && !list.length && <p className="sms-empty">{tab === "people" ? "没有找到联系人，可先到“角色”里添加" : "没有信息，点右上角写一条"}</p>}
                    </div>
                    <nav className="sms-nav">
                        {selected ? (
                            <button className="sms-glass sms-pill sms-del" disabled={!selected.length} onClick={() => { selected.forEach(id => { stopReply(id); drafts.delete(id); patch(id, () => null); }); setSelected(null); }}>删除所选（{selected.length}）</button>
                        ) : <>
                            <div className="sms-glass sms-tabs">
                                <button className={tab === "msg" ? "on" : ""} onClick={() => setTab("msg")}><MessageCircle size={22} />信息{unreadTotal > 0 && <strong className="sms-badge">{unreadTotal > 99 ? "99+" : unreadTotal}</strong>}</button>
                                <button className={tab === "people" ? "on" : ""} onClick={() => setTab("people")}><Users size={22} />联系人</button>
                            </div>
                            <button className="sms-glass sms-round sms-big" aria-label="搜索" onClick={() => setQuery(query === null ? "" : null)}>{query === null ? <Search /> : <X />}</button>
                        </>}
                    </nav>
                    </> : (() => {
                        const w = L[lang];
                        const pinned = tab === "msg" && !selected ? list.filter(x => x.t?.pinned) : [];
                        const rest = list.filter(x => !pinned.includes(x));
                        const rows = tab === "people" ? [...rest].sort((a, b) => letter(a.c.name).localeCompare(letter(b.c.name))) : rest;
                        const big = skin === "ja" && tab === "msg" && !pinned.length;
                        const face = (c: Character, t: Thread | undefined, size: number) => masked(t) ? <span className="sms-avatar" style={{ width: size, height: size, fontSize: size * 0.42 }}>?</span> : <Avatar c={c} size={size} />;
                        const toggle = (k: string) => setSelected(selected?.includes(k) ? selected.filter(x => x !== k) : [...(selected ?? []), k]);
                        return <>
                            <header className="sms-list-head">
                                {tab === "msg" ? <button className="sms-glass sms-pill" onClick={() => setSelected(selected ? null : [])}>{selected ? w.done : w.edit}</button>
                                    : <button className="sms-glass sms-round" aria-label="返回" onClick={() => { setTab("msg"); setQuery(null); }}><ChevronLeft /></button>}
                                <b className="sms-title">{big ? "" : tab === "msg" ? w.msg : w.people}</b>
                                {tab === "msg" ? <button className="sms-glass sms-round" aria-label="筛选" onClick={() => setMenu(!menu)}><ListFilter size={20} /></button>
                                    : <button className="sms-glass sms-round" aria-label="关闭" onClick={() => { setTab("msg"); setQuery(null); }}><X /></button>}
                            </header>
                            {menu && <div className="sms-veil" onClick={() => setMenu(false)}>
                                <div className="sms-glass sms-menu">
                                    {[false, true].map(v => <button key={String(v)} onClick={() => setOnlyUnread(v)}><i>{onlyUnread === v && <Check size={18} />}</i>{v ? w.unread : w.all}</button>)}
                                    {([["orig", "原样式"], ["ja", "日本語スタイル"], ["cn", "中文样式"]] as const).map(([v, name]) => <button key={v} onClick={() => pickSkin(v)}><i>{skin === v && <Check size={18} />}</i>{name}</button>)}
                                    <button onClick={onClose}><i />{w.home}</button>
                                </div>
                            </div>}
                            <div className="sms-scroll">
                                {big && <h1>{w.msg}</h1>}
                                {pinned.length > 0 && <div className="sms-pins">{pinned.map(({ c, k, t }) => <button key={k} onClick={() => open(c, k)}>
                                    {skin === "ja" && t?.messages.at(-1)?.text && <span className="sms-bubble">{t.messages.at(-1)!.text}</span>}
                                    {face(c, t, skin === "ja" ? 112 : 92)}
                                    <small>{!!t?.unread && <i className="sms-dot on" />}{skin === "ja" && !t?.unread && <i className="sms-dot gray" />}{title(c, t)}</small>
                                </button>)}</div>}
                                {tab === "people" && <div className="sms-index">{"ABCDEFGHIJKLMNOPQRSTUVWXYZ#".split("").map(x => <button key={x} onClick={() => scrollWithin(document.getElementById(`sms-l-${x}`))}>{x}</button>)}</div>}
                                {rows.map(({ c, k, t }, i) => {
                                    const last = t?.messages.at(-1);
                                    const on = selected?.includes(k);
                                    if (tab === "people") return <div key={k}>
                                        {(!i || letter(rows[i - 1].c.name) !== letter(c.name)) && <p className="sms-letter" id={`sms-l-${letter(c.name)}`}>{letter(c.name)}</p>}
                                        <button className="sms-contact" onClick={() => open(c, k)}>{face(c, t, 40)}{title(c, t)}</button>
                                    </div>;
                                    return <button key={k} className="sms-row" onClick={() => selected ? toggle(k) : open(c, k)}>
                                        {selected ? <i className={`sms-check${on ? " on" : ""}`}>{on && <Check size={14} />}</i> : <i className={`sms-dot${t?.unread ? " on" : ""}`} />}
                                        {face(c, t, 52)}
                                        <span className="sms-text">
                                            <span><b>{title(c, t)}</b>{t?.muted && <BellOff className="sms-mute" size={14} fill="currentColor" />}<time>{last && stamp(last.at, lang)} ›</time></span>
                                            <em>{pending.has(k) ? "正在输入…" : drafts.get(k)?.trim() ? `[草稿] ${drafts.get(k)}` : last?.text ?? ""}</em>
                                        </span>
                                    </button>;
                                })}
                                {ready && !list.length && <p className="sms-empty">{tab === "people" ? "没有找到联系人，可先到“角色”里添加" : "没有信息，点右下角写一条"}</p>}
                            </div>
                            <nav className="sms-nav">
                                {selected ? <>
                                    <button className="sms-glass sms-pill" disabled={!selected.length} onClick={() => { selected.forEach(id => patch(id, t => ({ ...t, pinned: !t.pinned }))); setSelected(null); }}>{w.pin}</button>
                                    <button className="sms-glass sms-pill sms-del" disabled={!selected.length} onClick={() => { selected.forEach(id => { stopReply(id); drafts.delete(id); patch(id, () => null); }); setSelected(null); }}>{w.del}（{selected.length}）</button>
                                </> : <>
                                    <label className="sms-glass sms-find"><Search size={20} /><input placeholder={w.search} value={query ?? ""} onChange={e => setQuery(e.target.value || null)} /></label>
                                    {tab === "msg" && <button className="sms-glass sms-round sms-compose" aria-label="新信息" onClick={() => setTab("people")}><MessageSquarePlus size={22} /></button>}
                                </>}
                            </nav>
                        </>;
                    })()}
                </>
            )}
        </div>
    );
}

const CSS = `
.sms-number{display:block;font-size:12px;color:#8e8e93;font-weight:400;font-variant-numeric:tabular-nums}
.sms .chat-classic .page-header-content{grid-template-columns:96px 1fr 96px;padding-left:16px;padding-right:16px}
.sms .chat-classic .page-header-right{gap:8px}
.sms .sms-set-count{display:flex;align-items:center;gap:6px;flex:none}
.sms .sms-set-count input{width:88px;height:auto;border:0;border-radius:10px;padding:6px 10px;background:rgba(128,128,128,.14);color:inherit;font-size:16px;text-align:right}
.sms{position:absolute;inset:0;z-index:50;display:flex;flex-direction:column;background:#fff;color:#000;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}
:where(.sms) button{border:0;background:none;color:inherit;font:inherit;cursor:pointer}
.sms .sms-glass{background:rgba(255,255,255,.72);backdrop-filter:blur(20px) saturate(180%);-webkit-backdrop-filter:blur(20px) saturate(180%);border:1px solid rgba(0,0,0,.08);box-shadow:0 6px 24px rgba(0,0,0,.08);border-radius:999px}
.sms .sms-round{width:44px;height:44px;display:grid;place-items:center;flex:none}
.sms .sms-pill{height:44px;padding:0 18px;font-weight:600}
.sms .sms-list-head{display:flex;align-items:center;gap:8px;padding:calc(var(--page-header-safe-top,48px) + 4px) 16px 8px}
.sms-scroll{flex:1;overflow-y:auto;min-height:0}
.sms h1{font-size:34px;font-weight:700;margin:4px 16px 8px}
.sms .sms-search{margin:0 16px 8px;width:calc(100% - 32px);padding:9px 14px;border-radius:12px;background:#eeeef0;border:0;font-size:16px}
.sms .sms-row{display:flex;align-items:center;gap:10px;width:100%;padding:0 12px 0 6px;text-align:left}
.sms-dot,.sms-check{width:10px;height:10px;border-radius:50%;flex:none}
.sms-dot.on{background:#007aff}
.sms-badge{flex:none;min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:#ff3b30;color:#fff;font-size:11px;line-height:18px;text-align:center;font-weight:600}
.sms-text em{flex:1;min-width:0}
.sms .sms-tabs button{position:relative}
.sms-tabs .sms-badge{position:absolute;top:0;right:16px}
.sms-check{width:20px;height:20px;border:1.5px solid #c7c7cc;display:grid;place-items:center;color:#fff}
.sms-check.on{background:#007aff;border-color:#007aff}
.sms-avatar{border-radius:50%;overflow:hidden;flex:none;display:grid;place-items:center;background:linear-gradient(#a5abb9,#858994);color:#fff}
.sms-avatar img{width:100%;height:100%;object-fit:cover}
.sms-text{flex:1;min-width:0;padding:11px 0;border-bottom:1px solid #e5e5ea}
.sms-text>span{display:flex;justify-content:space-between}
.sms-text time,.sms-text em{color:#8e8e93;font-size:15px;font-style:normal}
.sms-text em{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sms-empty{text-align:center;color:#8e8e93;padding:48px 24px}
.sms-nav{display:flex;justify-content:space-between;padding:8px 24px calc(env(safe-area-inset-bottom,0px) + 16px)}
.sms-tabs{display:flex;padding:4px}
.sms .sms-tabs button{display:flex;flex-direction:column;align-items:center;width:84px;padding:4px 0;border-radius:999px;font-size:11px;font-weight:600}
.sms .sms-tabs button.on{background:rgba(0,0,0,.07);color:#007aff}
.sms .sms-big{width:58px;height:58px}
.sms .sms-del{margin:auto;color:#ff3b30}
.sms .sms-del:disabled{opacity:.4}
.sms-veil{position:absolute;inset:0;z-index:2}
.sms .sms-menu{position:absolute;right:16px;top:calc(var(--page-header-safe-top,48px) + 54px);width:220px;border-radius:28px;padding:12px 8px;display:flex;flex-direction:column}
.sms-menu span{font-size:13px;color:#8e8e93;padding:4px 14px}
.sms .sms-menu button{display:flex;gap:8px;padding:11px 12px}
.sms-menu i{width:20px}
.sms-note{text-align:center;font-size:11px;color:#8e8e93;margin:6px 0}
.sms-sent{text-align:right;margin:2px 0 0}
.sms-col{display:flex;flex-direction:column;align-items:flex-start;max-width:78%}
.sms-col.me{align-items:flex-end;margin-left:auto}
.sms-quote{font-size:12px;color:#8e8e93;margin:2px 8px;white-space:pre-wrap}
.sms-viewer{position:fixed;inset:0;z-index:100;background:rgba(0,0,0,.94);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px}
.sms-viewer img{max-width:100%;max-height:80%;object-fit:contain}
.sms-viewer a{color:#fff;padding:10px 22px;border:1px solid rgba(255,255,255,.5);border-radius:999px}
.sms-anon{color:#38acfc;padding:4px}
.sms-anon-tag{display:block;font-size:10px;opacity:.7}
.sms-bar{display:flex;justify-content:space-between;padding:10px 4px}
.sms-select{position:absolute;inset:0;z-index:1001;background:rgba(0,0,0,.35);display:grid;place-items:center}
.sms-select textarea{width:84%;height:40%;border:0;border-radius:18px;padding:16px;font-size:17px}
.sms .sms-error{color:#ff3b30;font-size:13px;align-self:flex-end;text-align:right}
.sms-set{position:absolute;inset:0;z-index:60;display:flex;flex-direction:column;background:#f2f2f7}
.sms-set header{display:flex;align-items:center;gap:12px;padding:calc(var(--page-header-safe-top,48px) + 4px) 16px 8px}
.sms-set-body{flex:1;min-height:0;overflow-y:auto;padding:0 16px calc(env(safe-area-inset-bottom,0px) + 24px)}
.sms-set p{margin:16px 12px 6px;font-size:13px;color:#8e8e93}
.sms-set section{background:#fff;border-radius:22px;overflow:hidden}
.sms .sms-set-row{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;min-height:48px;padding:10px 16px;border-bottom:1px solid rgba(128,128,128,.18);font-size:15px;text-align:left}
.sms .sms-set-row:last-child{border-bottom:0}
.sms-set-row span{min-width:0;overflow-wrap:anywhere}
.sms-set-row small{display:block;color:#8e8e93;font-size:12px}
.sms-set-row select{border:0;border-radius:10px;padding:6px 10px;background:rgba(128,128,128,.14);color:inherit;font-size:15px}
.sms-set-row input{width:20px;height:20px}
.sms-photo{max-width:60vw;max-height:320px;border-radius:18px}
@media (prefers-color-scheme:dark){
.sms-set{background:#000}
.sms-set section{background:#1c1c1e}
.sms{background:#000;color:#fff}
.sms .sms-glass{background:rgba(44,44,46,.72);border-color:rgba(255,255,255,.12)}
.sms .sms-search{background:#1c1c1e;color:#fff}
.sms-text{border-color:#38383a}
.sms .sms-tabs button.on{background:rgba(255,255,255,.14)}
.sms .chat-room-wrapper{background-color:#000}
}
`;
const NEW_CSS = `.sms-title{flex:1;text-align:center;font-size:17px}
.sms .sms-list-head{justify-content:space-between}
.sms-text b{font-size:17px}
.sms-text em{white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;min-height:2.6em}
.sms-pins{display:flex;flex-wrap:wrap;justify-content:center;gap:16px 28px;padding:20px 16px 12px}
.sms .sms-pins button{position:relative;display:flex;flex-direction:column;align-items:center;gap:6px}
.sms-pins small{display:flex;align-items:center;gap:4px;color:#8e8e93}
.sms-bubble{position:absolute;top:-14px;left:28px;z-index:1;max-width:130px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;padding:8px 12px;border-radius:18px;background:#fff;color:#000;font-size:12px;box-shadow:0 4px 16px rgba(0,0,0,.14)}
.sms-letter{margin:0 20px;padding:12px 0 6px;color:#c7c7cc;border-bottom:1px solid #e5e5ea}
.sms .sms-contact{display:flex;align-items:center;gap:14px;width:100%;padding:11px 20px;text-align:left}
.sms-nav{gap:10px;align-items:center}
.sms .sms-find{flex:1;min-width:0;display:flex;align-items:center;gap:8px;height:48px;padding:0 16px}
.sms-find input{flex:1;min-width:0;border:0;outline:0;background:none;color:inherit;font-size:16px}
.sms .sms-compose{width:48px;height:48px}
.sms .sms-list-head{padding-left:19px;padding-right:19px}
.sms .sms-round{width:41px;height:41px}
.sms .sms-pill{height:41px;padding:0 15px}
.sms .sms-glass{border-color:rgba(0,0,0,.02);box-shadow:0 8px 28px rgba(0,0,0,.09)}
.sms h1{font-size:31px;font-weight:800;margin:0 21px 4px}
.sms .sms-row{gap:0;padding:0 18px 0 0;height:81px}
.sms-row>.sms-dot,.sms-row>.sms-check{margin:0 7px}
.sms-row>.sms-avatar{margin-right:14px}
.sms-text{align-self:stretch;padding:12px 0 0}
.sms-text b{flex:1;font-size:16px;font-weight:700}
.sms-text time,.sms-text em{font-size:12.5px;font-weight:300}
.sms-text em{line-height:21px;min-height:0;margin-top:3px}
.sms-mute{order:3;position:absolute;right:19px;margin-top:33px;color:#c7c7cc}
.sms-cn .sms-row>.sms-avatar{width:40px!important;height:40px!important}
.sms-cn .sms-row{height:75px}
.sms-cn .sms-text em{font-size:13.5px;line-height:18px}
.sms-cn .sms-text b{font-size:14px}
.sms-ja .sms-bubble{top:-4px;left:50%;margin-left:-20px;max-width:150px;padding:9px 13px;font-size:11px;overflow:visible}
.sms-dot.gray{background:#c7c7cc;width:8px;height:8px}
.sms-nav{padding-left:26px;padding-right:26px}
.sms .sms-nav{box-sizing:border-box;width:100%;min-width:0}
.sms .sms-nav .sms-find{box-sizing:border-box;flex:1 1 0;width:0;min-width:0}
.sms .sms-find{height:45px;color:#777;font-weight:600;text-align:left}
.sms .sms-compose{width:45px;height:45px}
.sms.sms-sheet,.sms.sms-new{background:#ccc}
.sms-sheet .sms-list-head,.sms-newhead{margin-top:calc(var(--page-header-safe-top,48px) + 8px);background:#fff;border-radius:38px 38px 0 0;padding:18px 19px 10px}
.sms-sheet .sms-scroll,.sms-sheet .sms-nav{background:#fff}
.sms-sheet .sms-scroll{position:relative;padding-top:12px}
.sms-letter{margin:0 17px;padding:16px 0 9px;font-size:12.5px}
.sms .sms-contact{padding:7px 17px;gap:13px;font-size:12.5px}
.sms-contact>.sms-avatar{width:32px!important;height:32px!important;font-size:13px!important}
.sms-index{position:fixed;right:2px;top:130px;display:flex;flex-direction:column;z-index:1}
.sms .sms-index button{padding:0 3px;font-size:10px;line-height:12.8px;font-weight:700;color:#007aff}
.sms.sms-new .chat-app{top:calc(var(--page-header-safe-top,48px) + 8px);border-radius:38px 38px 0 0;overflow:hidden;background:#fff}
.sms-new .chat-room-wrapper{background:#fff}
.sms-newhead{margin:0;text-align:center}
/* 新信息页的消息区排在标题下面：它原本绝对定位铺满整页，会盖住关闭钮和收件人 */
.sms.sms-new .chat-room-wrapper>.page-body{position:static!important;flex:1 1 0!important;min-height:0;padding-top:0!important}
/* 导入的美化不能盖住或藏掉标题区和关闭钮 */
.sms .sms-newhead{position:relative!important;z-index:20!important;pointer-events:auto!important}
.sms .sms-newhead>div button{display:grid!important;visibility:visible!important;opacity:1!important;pointer-events:auto!important;z-index:21!important}
.sms-newhead>div{position:relative;height:41px;line-height:41px}
.sms-newhead>div button{position:absolute;right:0;top:0}
.sms-newhead .sms-to{display:block;width:100%;height:43px;margin:24px 0 20px;padding:0 15px;text-align:left;font-size:11.5px;color:#888}
.sms-to span{margin-left:6px;color:#b4d2f5}
.sms-newhead p{font-size:9px;color:#aaa}
.sms-new .chat-classic-plus{width:41px;height:41px;border-radius:50%;box-shadow:0 8px 28px rgba(0,0,0,.09);background:#fff}
.sms-new .chat-classic-box{border:0;border-radius:22px;min-height:42px;box-shadow:0 8px 28px rgba(0,0,0,.09);background:#fff}
.sms-new .chat-classic-subject{display:none}
.sms-new .chat-classic-send{width:40px;height:30px;border-radius:15px;background:#007aff;color:#fff}
.sms-new .chat-classic-send:disabled{background:#d9e6ff}
.sms .sms-picker{margin:8px 7px 7px;height:322px;border-radius:31px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;position:relative;color:#8e8e93;font-size:13px}
.sms-picker>i{position:absolute;top:6px;width:39px;height:5px;border-radius:3px;background:#c7c7cc}
.sms .sms-picker button{background:#007aff;color:#fff;border-radius:999px;padding:11px 20px}
.sms-info{position:absolute;inset:0;z-index:55;display:flex;flex-direction:column;background:#fff}
.sms-info-body{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;align-items:center;padding:calc(var(--page-header-safe-top,48px) + 4px) 16px 16px;position:relative}
.sms-info-body>*{flex:none}
.sms .sms-info-back{position:absolute;left:19px;top:calc(var(--page-header-safe-top,48px) + 10px)}
.sms .sms-info-edit{position:absolute;right:15px;top:calc(var(--page-header-safe-top,48px) + 10px)}
.sms-info h2{font-size:20px;font-weight:800;margin:10px 0 16px}
.sms-actions{display:flex;gap:26px}
.sms .sms-actions button{width:44px;height:44px;border-radius:50%;background:#eee;display:grid;place-items:center}
.sms .sms-actions button:disabled{color:#bbb}
.sms-seg{display:flex;gap:8px;margin:14px 0 18px}
.sms .sms-seg button{padding:8px 16px;font-size:13px;font-weight:600;color:#888;border-radius:999px}
.sms .sms-seg button.sms-glass{color:#000}
.sms-card{width:100%;background:#f0f0f3;border-radius:20px;margin-bottom:13px;overflow:hidden}
.sms .sms-line{display:flex;width:100%;justify-content:space-between;align-items:center;padding:13px 18px;min-height:47px;text-align:left;font-size:13.5px;font-weight:600}
.sms-tel span{padding-left:28px}
.sms-tel small{display:block;color:#888}
.sms .sms-blue,.sms-foot span{color:#007aff}
.sms .sms-red{color:#e33}
.sms-switch{width:44px;height:26px;border-radius:13px;background:#d8d8dc;padding:2px;flex:none}
.sms-switch::before{content:"";display:block;width:26px;height:22px;border-radius:11px;background:#fff}
.sms-switch.on{background:#34c759}
.sms-switch.on::before{margin-left:14px}
.sms-foot{align-self:flex-start;margin:80px 18px 0;font-size:11px;color:#888}
.sms-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:3px;width:100%}
.sms-grid img{width:100%;aspect-ratio:1;object-fit:cover}
@media (prefers-color-scheme:dark){
.sms-info{background:#000}
.sms-card,.sms .sms-actions button{background:#1c1c1e}
.sms .sms-seg button.sms-glass{color:#fff}
.sms.sms-sheet,.sms.sms-new{background:#222}
.sms-sheet .sms-list-head,.sms-sheet .sms-scroll,.sms-sheet .sms-nav,.sms.sms-new .chat-app,.sms-new .chat-room-wrapper,.sms-new .chat-classic-box,.sms-new .chat-classic-plus,.sms-ja .sms-bubble{background:#000;color:#fff}
.sms-set{background:#000}
.sms-set section{background:#1c1c1e}
.sms{background:#000;color:#fff}
.sms .sms-glass{background:rgba(44,44,46,.72);border-color:rgba(255,255,255,.12)}
.sms .sms-search{background:#1c1c1e;color:#fff}
.sms-text{border-color:#38383a}
.sms .sms-tabs button.on{background:rgba(255,255,255,.14)}
.sms .chat-room-wrapper{background-color:#000}
}
`;
