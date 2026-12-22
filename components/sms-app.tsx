"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, Image as ImageIcon, Wallpaper, Camera, Check, ChevronLeft, ArrowUp, ListFilter, MessageCircle, Smile, Sticker as StickerIcon, Brain, Search, SquarePen, Users, X } from "lucide-react";
import { hydrateKvDb, kvGet, kvSet } from "@/lib/kv-db";
import { loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import { loadApiConfigs, loadBindingConfig, loadWorldBooks, resolveBinding, resolveUserIdentity } from "@/lib/settings-storage";
import { simpleLLMCallPreferStream } from "@/lib/simple-llm-stream";
import { translateReasoningText } from "@/lib/reasoning-translate";
import type { ChatMessage } from "@/lib/chat-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "@/lib/memory-service";
import { loadMemoryConfig, saveMemoryEntry } from "@/lib/memory-storage";
import { formatCoreMemories, formatLongTermMemories } from "@/lib/memory-injector";
import { loadChatSessions, loadChatMessages, loadChatAppSettings } from "@/lib/chat-storage";
import { shouldSendChatInputOnEnter } from "@/lib/chat-input-keyboard";
import { DEFAULT_SMS_SETTINGS, SMS_STORE_KEY, type SmsSettings } from "@/lib/sms-context";
import { SmsSettingsPage } from "@/components/sms-settings";
import { EmojiPanel, StickerPanel } from "@/components/chat/emoji-panel";
import { getBlockState, setBlock, UNBLOCK_TAG } from "@/lib/chat-block";
import { sendBrowserNotification } from "@/lib/browser-notification";
import { SessionCustomCSS } from "@/components/ui/session-custom-css";
import { IosMessageMenu, MessageDecor } from "@/components/chat/ios-message-menu";
import "@/components/chat/chat-classic.css";

type Sticker = { name: string; url: string };
type Msg = { id: string; me: boolean; text: string; at: number; reaction?: string; attachedSticker?: Sticker; quote?: string; retracted?: boolean; image?: string; subtext?: string };
type Thread = { messages: Msg[]; unread: number; error?: string; background?: string; summarizedAt?: number; harassAt?: number; harassCount?: number; settings?: Partial<SmsSettings> };
type Store = Record<string, Thread>;

const KEY = SMS_STORE_KEY;
const EVENT = "sms-updated";
const pending = new Set<string>(); // 模块级：退出短信后回复照常完成
let openId: string | null = null;

const read = (): Store => { try { return JSON.parse(kvGet(KEY) || "{}"); } catch { return {}; } };
const settingsOf = (t?: Thread): SmsSettings => ({ ...DEFAULT_SMS_SETTINGS, ...t?.settings });
function patch(id: string, fn: (t: Thread) => Thread | null) {
    const store = read();
    const next = fn(store[id] ?? { messages: [], unread: 0 });
    if (next) store[id] = next; else delete store[id];
    kvSet(KEY, JSON.stringify(store));
    window.dispatchEvent(new Event(EVENT));
}
const newMsg = (me: boolean, text: string): Msg => ({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, me, text, at: Date.now() });

// 缩小到长边 1280 再存，避免原图撑爆本地存储
async function shrink(file: File): Promise<string> {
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
async function summarize(c: Character, user: string, config: Parameters<typeof simpleLLMCallPreferStream>[0], force = false): Promise<string> {
    const thread = read()[c.id];
    const settings = settingsOf(thread);
    const fresh = (thread?.messages.filter(m => !m.retracted && m.at > (thread.summarizedAt ?? 0)) ?? []).slice(-200);
    if (summarizing.has(c.id)) return "正在总结中";
    if (!fresh.length) return "没有新的短信需要总结";
    if (!force && (!settings.autoSummarize || fresh.length < settings.every)) return "";
    summarizing.add(c.id);
    try {
        const log = fresh.map(m => `${m.me ? user : c.name}：${m.text}`).join("\n");
        const res = await simpleLLMCallPreferStream(config, [{ role: "user", content: `把下面${user}和${c.name}的短信总结成一段简短的记忆，只写发生的事和重要信息，直接输出正文。\n${log}` }], { temperature: 0.3, label: c.name });
        const content = res.content?.trim();
        if (!content || !read()[c.id]) return res.error || "总结失败";
        const now = new Date().toISOString();
        await saveMemoryEntry({ id: `sms-${c.id}-${Date.now()}`, characterId: c.id, sourceApp: "chat", type: "long_term", content: `（短信）${content}`, importance: 0.5, createdAt: now, updatedAt: now, metadata: { from: "sms" } });
        patch(c.id, t => ({ ...t, summarizedAt: fresh[fresh.length - 1].at }));
        return "已写入记忆库";
    } catch (e) {
        console.warn("[sms] 写入记忆失败", e);
        return e instanceof Error ? e.message : "总结失败";
    } finally {
        summarizing.delete(c.id);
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

async function requestReply(c: Character, initiate = false) {
    if (pending.has(c.id)) return;
    const history = read()[c.id]?.messages ?? [];
    const last = history[history.length - 1];
    if (!initiate && !last?.me) return;
    pending.add(c.id);
    patch(c.id, t => ({ ...t, error: undefined }));
    try {
        const { slot, config } = smsConfig(c);
        const settings = settingsOf(read()[c.id]);
        if (!config) throw new Error("还没有绑定 API，请到 设置 → 绑定管理 里配置");
        const user = resolveUserIdentity(c.id, "sms")?.name || "用户";
        const system = `你是${c.name}，正在用手机短信和${user}聊天。\n人设：${c.persona}\n像真人发短信那样回复：口语、简短，1到3条，每条单独一行。不要旁白、动作描写和名字前缀。`;
        const chat = chatContext(c, user, settings.chatLog);
        const world = worldInfo(slot.worldBookIds ?? [], history.slice(-6).map(m => m.text).join("\n"));
        // 主动发第一条时没有短信可作检索词，用角色名兜底
        const memory = settings.useMemory ? await memories(c.id, history.slice(-6).map(m => m.text).join("\n") || c.name) : "";
        const res = await simpleLLMCallPreferStream(config, [
            { role: "system", content: [system, chat, world && `世界设定：\n${world}`, memory && `你记得的事：\n${memory}`].filter(Boolean).join("\n") },
            ...history.filter(m => !m.retracted).slice(-settings.context).map(m => ({
                role: m.me ? "user" as const : "assistant" as const,
                content: (m.subtext ? `（主题：${m.subtext}）` : "") + (m.quote ? `（引用：${m.quote}）` : "") + m.text + (m.reaction ? `（我对这条回应了${m.reaction}）` : "") + (m.attachedSticker ? `（我在这条上贴了贴纸：${m.attachedSticker.name}）` : ""),
            })),
            ...(initiate ? [{ role: "user" as const, content: "（系统提示，不是对方发的短信）现在由你主动给对方发短信，不要重复之前发过的话。" }] : []),
        ], { label: c.name });
        let lines = (res.content || "").split("\n").map(s => s.trim()).filter(Boolean);
        if (!lines.length) throw new Error(res.error || "对方没有回复");
        if (lines.some(l => l.includes(UNBLOCK_TAG))) {
            const session = loadChatSessions().find(s => !s.isGroup && s.contactId === c.id);
            if (session && getBlockState(session.id).byCharacter) setBlock(session.id, "character", false, `${c.name}解除了对你的拉黑`);
            lines = lines.map(l => l.split(UNBLOCK_TAG).join("").trim()).filter(Boolean);
        }
        // 会话在等待期间被删除时，不再写回
        if (read()[c.id]) patch(c.id, t => ({ ...t, messages: [...t.messages, ...lines.map(l => newMsg(false, l))], unread: openId === c.id ? 0 : t.unread + lines.length }));
        pending.delete(c.id);
        if (initiate && lines.length) sendBrowserNotification(c.name, { body: lines[0] });
        void summarize(c, user, config);
        window.dispatchEvent(new Event(EVENT));
        // 等待期间又发了新消息：挪到回复之后，接着回
        const fresh = (read()[c.id]?.messages ?? []).filter(m => m.me && !history.some(h => h.id === m.id));
        if (fresh.length) {
            patch(c.id, t => ({ ...t, messages: [...t.messages.filter(m => !fresh.some(f => f.id === m.id)), ...fresh] }));
            void requestReply(c);
        }
    } catch (e) {
        pending.delete(c.id);
        if (read()[c.id]) patch(c.id, t => ({ ...t, error: e instanceof Error ? e.message : String(e) }));
    }
}

const MAX_UNANSWERED = 3; // 用户一直不回时最多主动轰炸几轮

/** 挂在主界面：被用户拉黑的角色会主动发短信 */
export function BlockedSmsScheduler() {
    useEffect(() => {
        const tick = async () => {
            await hydrateKvDb();
            const characters = loadCharacters();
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
                    void requestReply(c, true);
                }
            }
        };
        const timer = window.setInterval(() => void tick(), 10_000);
        return () => window.clearInterval(timer);
    }, []);
    return null;
}

const clock = (at: number) => new Date(at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
const day = (at: number) => new Date(at).toDateString() === new Date().toDateString() ? "今天" : new Date(at).toLocaleDateString("zh-CN", { month: "long", day: "numeric" });

function Avatar({ c, size }: { c: Character; size: number }) {
    return <span className="sms-avatar" style={{ width: size, height: size, fontSize: size * 0.42 }}>{c.avatar ? <img src={c.avatar} alt="" /> : c.name.slice(0, 1)}</span>;
}

export function SmsApp({ onClose }: { onClose: () => void }) {
    const [ready, setReady] = useState(false);
    const [, setTick] = useState(0);
    const [active, setActive] = useState<Character | null>(null);
    const [tab, setTab] = useState<"msg" | "people">("msg");
    const [menu, setMenu] = useState(false);
    const [onlyUnread, setOnlyUnread] = useState(false);
    const [selected, setSelected] = useState<string[] | null>(null);
    const [query, setQuery] = useState<string | null>(null);
    const [draft, setDraft] = useState("");
    const [menuId, setMenuId] = useState<string | null>(null);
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
        void hydrateKvDb().then(() => setReady(true));
        return () => { window.removeEventListener(EVENT, refresh); openId = null; };
    }, []);

    const store = ready ? read() : {};
    const thread = active ? store[active.id] : undefined;
    const count = thread?.messages.length ?? 0;
    const typing = active ? pending.has(active.id) : false;
    useEffect(() => { bottom.current?.scrollIntoView(); }, [active, count, typing]);

    const open = (c: Character) => {
        openId = c.id;
        setActive(c);
        setDraft(""); setQuote(null); setEditing(null); setPicked(null); setMenuId(null); setPanel(null); setSubject(""); setShowSettings(false); setSelecting(null);
        if (store[c.id]?.unread) patch(c.id, t => ({ ...t, unread: 0 }));
    };
    const send = () => {
        const text = draft.trim();
        if (!active || !text) return;
        if (editing) {
            patch(active.id, t => ({ ...t, messages: t.messages.map(m => m.id === editing ? { ...m, text } : m) }));
        } else {
            patch(active.id, t => ({ ...t, error: undefined, messages: [...t.messages, { ...newMsg(true, text), quote: quote ?? undefined, subtext: subject.trim() || undefined }] }));
            patch(active.id, t => ({ ...t, harassCount: 0 }));
            void requestReply(active);
        }
        if (!editing) setSubject("");
        setDraft(""); setQuote(null); setEditing(null); setPanel(null);
    };
    // 和聊天室的气泡按钮一致：有字就发送，没字就让对方主动发
    const trigger = () => {
        if (draft.trim()) send();
        else if (active) void requestReply(active, true);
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
        patch(active.id, t => ({ ...t, error: undefined, harassCount: 0, messages: [...t.messages, { ...newMsg(true, `[表情包：${name}]`), image: url }] }));
        void requestReply(active);
        setPanel(null);
    };
    const summarizeNow = async (c: Character) => {
        const { config } = smsConfig(c);
        if (!config) return "还没有绑定 API，请到 设置 → 绑定管理 里配置";
        return summarize(c, resolveUserIdentity(c.id, "sms")?.name || "用户", config, true);
    };
    const edit = (fn: (list: Msg[]) => Msg[]) => { if (active) patch(active.id, t => ({ ...t, error: undefined, messages: fn(t.messages) })); };
    const update = (id: string, change: Partial<Msg>) => edit(l => l.map(m => m.id === id ? { ...m, ...change } : m));
    const retryFrom = (id: string) => {
        if (!active || pending.has(active.id)) return;
        edit(l => { const head = l.slice(0, l.findIndex(m => m.id === id)); while (head.length && !head[head.length - 1].me) head.pop(); return head; });
        void requestReply(active);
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
        const file = input.files?.[0], c = active;
        input.value = "";
        if (!file || !c) return;
        const url = await shrink(file);
        if (asWall) patch(c.id, t => ({ ...t, background: url }));
        else {
            patch(c.id, t => ({ ...t, error: undefined, messages: [...t.messages, { ...newMsg(true, "[图片]"), image: url }] }));
            void requestReply(c);
        }
    };

    const enterToSend = ready && loadChatAppSettings().enterToSendEnabled === true;
    const q = (query ?? "").trim().toLowerCase();
    const lastAt = (c: Character) => store[c.id]?.messages.at(-1)?.at ?? 0;
    const list = (ready ? loadCharacters() : [])
        .filter(c => tab === "people" || (store[c.id] && (!onlyUnread || store[c.id].unread)))
        .filter(c => !q || c.name.toLowerCase().includes(q) || store[c.id]?.messages.some(m => m.text.toLowerCase().includes(q)))
        .sort((a, b) => lastAt(b) - lastAt(a));

    return (
        <div className="sms">
            <style>{CSS}</style>
            {active ? (
                <div className="chat-app absolute inset-0 flex flex-col overflow-hidden">
                    <div className="chat-room-layer absolute inset-0">
                        <div className="chat-room-wrapper chat-classic page-shell inset-0 flex flex-col" style={thread?.background ? { backgroundImage: `url(${thread.background})`, backgroundSize: "cover", backgroundPosition: "center" } : undefined}>
                            <header className="page-header chat-room-main-pane">
                                <div className="page-header-safe-area" />
                                <div className="page-header-content">
                                    <button className="page-back-btn" type="button" aria-label="返回" onClick={() => { openId = null; setActive(null); }}><ChevronLeft size={24} strokeWidth={1.5} /></button>
                                    <span className="page-title">
                                        <span className="chat-classic-avatar">{active.avatar ? <img src={active.avatar} alt="" /> : <Avatar c={active} size={56} />}</span>
                                        <span className="chat-classic-name">{active.name}</span>
                                        {typing && <span className="chat-typing-indicator">对方正在输入<span className="chat-typing-dots"><i /><i /><i /></span></span>}
                                    </span>
                                    <span className="page-header-right"><button className="page-back-btn" type="button" aria-label="短信记忆设置" onClick={() => setShowSettings(true)}><Brain size={21} strokeWidth={1.5} /></button></span>
                                </div>
                            </header>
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
                                                            {m.subtext && <strong className="chat-classic-subtext">{m.subtext}</strong>}
                                                            {m.image ? <img className="sms-photo" src={m.image} alt="图片" /> : <span className="whitespace-pre-wrap">{m.text}</span>}
                                                            <MessageDecor message={asChat(m)} />
                                                        </div>
                                                        {translations[m.id] && <small className="sms-quote">{translations[m.id]}</small>}
                                                    </div>
                                                </div>
                                            )}
                                            {!next && m.me && !m.retracted && !thread.error && <p className="sms-note sms-sent">已送达</p>}
                                        </div>
                                    );
                                })}
                                {thread?.error && !typing && <button className="sms-error" onClick={() => void requestReply(active)}>{thread.error}。点按重试</button>}
                                <div ref={bottom} />
                            </div>
                            <div className="chat-input-bar chat-room-main-pane flex flex-col">
                                {(quote || editing) && <button className="sms-note" onClick={() => { setQuote(null); if (editing) setDraft(""); setEditing(null); }}>{editing ? "正在编辑" : `引用：${quote}`} ✕</button>}
                                {picked ? (
                                    <div className="sms-bar">
                                        <button onClick={() => setPicked(null)}>取消</button>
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
                                                        onChange={e => setDraft(e.target.value)}
                                                        onFocus={() => setPanel(null)}
                                                        onKeyDown={e => { if (shouldSendChatInputOnEnter(e, enterToSend)) { e.preventDefault(); send(); } }}
                                                        enterKeyHint={enterToSend ? "send" : "enter"} />
                                                    <div className="chat-input-actions">
                                                        <button type="button" className="ui-bare-btn chat-classic-send" aria-label="发送" disabled={!draft.trim()} onClick={send}><ArrowUp size={20} strokeWidth={2.6} /></button>
                                                        <button type="button" className="ui-bare-btn" aria-label="让对方回复" title="让对方回复" disabled={typing} onClick={trigger}>
                                                            <svg width="23" height="23" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                                                                <path fillRule="evenodd" d="M12 3C6.5 3 2 6.7 2 11.25c0 2.6 1.45 4.9 3.75 6.4-.15 1.2-.7 2.3-1.6 3.15 1.9-.1 3.6-.8 4.9-1.85.95.2 1.9.3 2.95.3 5.5 0 10-3.55 10-8S17.5 3 12 3zM6.2 11.25a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0-2.6 0zM10.7 11.25a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0-2.6 0zM15.2 11.25a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0-2.6 0z" />
                                                            </svg>
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                        {panel === "plus" && <>
                                            <div className="chat-classic-shade" onClick={() => setPanel(null)} />
                                            <div className="cc-vmenu">
                                                {([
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
                                        menuMsg.me
                                            ? { label: "撤回消息", onClick: () => update(menuMsg.id, { retracted: true }) }
                                            : { label: "重试以下", danger: true, onClick: () => retryFrom(menuMsg.id) },
                                        { label: "删除", danger: true, onClick: () => edit(l => l.filter(m => m.id !== menuMsg.id)) },
                                        { label: "删除以下", danger: true, onClick: () => edit(l => l.slice(0, l.findIndex(m => m.id === menuMsg.id))) },
                                    ].map(x => ({ ...x, onClick: () => { x.onClick(); setMenuId(null); } }))} />
                            )}
                        </div>
                    </div>
                    <SessionCustomCSS css={kvGet("chat-app-custom-css") || ""} scope=".chat-app" />
                    {showSettings && (
                        <SmsSettingsPage characterId={active.id} name={active.name} settings={settingsOf(thread)}
                            onChange={change => patch(active.id, t => ({ ...t, settings: { ...t.settings, ...change } }))}
                            onSummarize={() => summarizeNow(active)} onClose={() => setShowSettings(false)} />
                    )}
                    {selecting !== null && <div className="sms-select" onClick={() => setSelecting(null)}><textarea readOnly value={selecting} onClick={e => e.stopPropagation()} /></div>}
                </div>
            ) : (
                <>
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
                        </div>
                    </div>}
                    <div className="sms-scroll">
                        <h1>{tab === "msg" ? "信息" : "联系人"}</h1>
                        {query !== null && <input autoFocus className="sms-search" placeholder="搜索" value={query} onChange={e => setQuery(e.target.value)} />}
                        {list.map(c => {
                            const t = store[c.id], last = t?.messages.at(-1);
                            const on = selected?.includes(c.id);
                            return (
                                <button key={c.id} className="sms-row" onClick={() => selected ? setSelected(on ? selected.filter(x => x !== c.id) : [...selected, c.id]) : open(c)}>
                                    {selected ? <i className={`sms-check${on ? " on" : ""}`}>{on && <Check size={14} />}</i> : <i className={`sms-dot${t?.unread ? " on" : ""}`} />}
                                    <Avatar c={c} size={48} />
                                    <span className="sms-text">
                                        <span><b>{c.name}</b>{last && <time>{day(last.at) === "今天" ? clock(last.at) : day(last.at)}</time>}</span>
                                        <em>{pending.has(c.id) ? "正在输入…" : last?.text ?? "发送第一条信息"}</em>
                                    </span>
                                </button>
                            );
                        })}
                        {ready && !list.length && <p className="sms-empty">{tab === "people" ? "没有找到联系人，可先到“角色”里添加" : "没有信息，点右上角写一条"}</p>}
                    </div>
                    <nav className="sms-nav">
                        {selected ? (
                            <button className="sms-glass sms-pill sms-del" disabled={!selected.length} onClick={() => { selected.forEach(id => patch(id, () => null)); setSelected(null); }}>删除所选（{selected.length}）</button>
                        ) : <>
                            <div className="sms-glass sms-tabs">
                                <button className={tab === "msg" ? "on" : ""} onClick={() => setTab("msg")}><MessageCircle size={22} />信息</button>
                                <button className={tab === "people" ? "on" : ""} onClick={() => setTab("people")}><Users size={22} />联系人</button>
                            </div>
                            <button className="sms-glass sms-round sms-big" aria-label="搜索" onClick={() => setQuery(query === null ? "" : null)}>{query === null ? <Search /> : <X />}</button>
                        </>}
                    </nav>
                </>
            )}
        </div>
    );
}

const CSS = `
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
