"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Check, ChevronLeft, ArrowUp, ListFilter, MessageCircle, Search, SquarePen, Users, X } from "lucide-react";
import { hydrateKvDb, kvGet, kvSet } from "@/lib/kv-db";
import { loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity } from "@/lib/settings-storage";
import { simpleLLMCallPreferStream } from "@/lib/simple-llm-stream";

type Msg = { id: string; me: boolean; text: string; at: number };
type Thread = { messages: Msg[]; unread: number; error?: string };
type Store = Record<string, Thread>;

const KEY = "sms_threads_v1";
const EVENT = "sms-updated";
const pending = new Set<string>(); // 模块级：退出短信后回复照常完成
let openId: string | null = null;

const read = (): Store => { try { return JSON.parse(kvGet(KEY) || "{}"); } catch { return {}; } };
function patch(id: string, fn: (t: Thread) => Thread | null) {
    const store = read();
    const next = fn(store[id] ?? { messages: [], unread: 0 });
    if (next) store[id] = next; else delete store[id];
    kvSet(KEY, JSON.stringify(store));
    window.dispatchEvent(new Event(EVENT));
}
const newMsg = (me: boolean, text: string): Msg => ({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, me, text, at: Date.now() });

async function requestReply(c: Character) {
    if (pending.has(c.id)) return;
    const history = read()[c.id]?.messages ?? [];
    const last = history[history.length - 1];
    if (!last?.me) return;
    pending.add(c.id);
    patch(c.id, t => ({ ...t, error: undefined }));
    try {
        const slot = resolveBinding(loadBindingConfig(), c.id, "sms");
        const config = loadApiConfigs().find(a => a.id === slot.apiConfigId);
        if (!config) throw new Error("还没有绑定 API，请到 设置 → 绑定管理 里配置");
        const user = resolveUserIdentity(c.id, "sms")?.name || "用户";
        const system = `你是${c.name}，正在用手机短信和${user}聊天。\n人设：${c.persona}\n像真人发短信那样回复：口语、简短，1到3条，每条单独一行。不要旁白、动作描写和名字前缀。`;
        const res = await simpleLLMCallPreferStream(config, [
            { role: "system", content: system },
            ...history.slice(-30).map(m => ({ role: m.me ? "user" as const : "assistant" as const, content: m.text })),
        ], { label: c.name });
        const lines = (res.content || "").split("\n").map(s => s.trim()).filter(Boolean);
        if (!lines.length) throw new Error(res.error || "对方没有回复");
        // 会话在等待期间被删除时，不再写回
        if (read()[c.id]) patch(c.id, t => ({ ...t, messages: [...t.messages, ...lines.map(l => newMsg(false, l))], unread: openId === c.id ? 0 : t.unread + lines.length }));
        pending.delete(c.id);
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
        setDraft("");
        if (store[c.id]?.unread) patch(c.id, t => ({ ...t, unread: 0 }));
    };
    const send = () => {
        const text = draft.trim();
        if (!active || !text) return;
        patch(active.id, t => ({ ...t, error: undefined, messages: [...t.messages, newMsg(true, text)] }));
        setDraft("");
        void requestReply(active);
    };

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
                <>
                    <header className="sms-chat-head">
                        <button className="sms-glass sms-round" aria-label="返回" onClick={() => { openId = null; setActive(null); }}><ChevronLeft /></button>
                        <div className="sms-who"><Avatar c={active} size={48} /><b className="sms-glass">{active.name}</b></div>
                        <span style={{ width: 44 }} />
                    </header>
                    <div className="sms-scroll sms-chat">
                        {thread?.messages.map((m, i, all) => {
                            const prev = all[i - 1], next = all[i + 1];
                            const gap = !prev || m.at - prev.at > 15 * 60000;
                            const tail = !next || next.me !== m.me || next.at - m.at > 15 * 60000;
                            return (
                                <div key={m.id} className="sms-item">
                                    {gap && <time>{day(m.at)} {clock(m.at)}</time>}
                                    <p className={`sms-bubble ${m.me ? "me" : "you"}${tail ? " tail" : ""}`}>{m.text}</p>
                                    {!next && m.me && !thread.error && <small>已送达</small>}
                                </div>
                            );
                        })}
                        {typing && <p className="sms-bubble you tail sms-typing" aria-label="正在输入"><i /><i /><i /></p>}
                        {thread?.error && !typing && <button className="sms-error" onClick={() => void requestReply(active)}>{thread.error}。点按重试</button>}
                        <div ref={bottom} />
                    </div>
                    <footer className="sms-input">
                        <div className="sms-glass">
                            <input value={draft} placeholder="iMessage 信息" onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) send(); }} />
                            {draft.trim() && <button className="sms-send" aria-label="发送" onClick={send}><ArrowUp size={18} strokeWidth={3} /></button>}
                        </div>
                    </footer>
                </>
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
.sms button{border:0;background:none;color:inherit;font:inherit;cursor:pointer}
.sms .sms-glass{background:rgba(255,255,255,.72);backdrop-filter:blur(20px) saturate(180%);-webkit-backdrop-filter:blur(20px) saturate(180%);border:1px solid rgba(0,0,0,.08);box-shadow:0 6px 24px rgba(0,0,0,.08);border-radius:999px}
.sms .sms-round{width:44px;height:44px;display:grid;place-items:center;flex:none}
.sms .sms-pill{height:44px;padding:0 18px;font-weight:600}
.sms header{display:flex;align-items:center;gap:8px;padding:calc(var(--page-header-safe-top,48px) + 4px) 16px 8px}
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
.sms .sms-chat-head{justify-content:space-between;align-items:flex-start}
.sms-who{display:flex;flex-direction:column;align-items:center;gap:4px}
.sms .sms-who b{font-size:12px;padding:2px 12px}
.sms-chat{padding:8px 16px;display:flex;flex-direction:column}
.sms-item{display:flex;flex-direction:column}
.sms-chat time{align-self:center;font-size:11px;color:#8e8e93;margin:14px 0 8px}
.sms-bubble{position:relative;max-width:75%;margin:1px 0;padding:8px 13px;border-radius:19px;font-size:17px;line-height:1.3;white-space:pre-wrap;overflow-wrap:anywhere}
.sms-bubble.me{align-self:flex-end;background:#007aff;color:#fff}
.sms-bubble.you{align-self:flex-start;background:#e9e9eb}
.sms-bubble.tail{margin-bottom:7px}
.sms-bubble.tail::after{content:"";position:absolute;bottom:0;width:12px;height:16px;background:inherit}
.sms-bubble.me.tail::after{right:-5px;clip-path:path("M0 0C1 9 5 14 12 16C7 17 2 15 0 13Z")}
.sms-bubble.you.tail::after{left:-5px;clip-path:path("M12 0C11 9 7 14 0 16C5 17 10 15 12 13Z")}
.sms-item small{align-self:flex-end;font-size:11px;color:#8e8e93}
.sms-typing{display:flex;gap:4px;padding:14px}
.sms-typing i{width:8px;height:8px;border-radius:50%;background:#8e8e93;animation:sms-blink 1.2s infinite}
.sms-typing i:nth-child(2){animation-delay:.2s}.sms-typing i:nth-child(3){animation-delay:.4s}
@keyframes sms-blink{40%{opacity:.3}}
.sms .sms-error{color:#ff3b30;font-size:13px;align-self:flex-end;text-align:right}
.sms-input{padding:8px 16px calc(env(safe-area-inset-bottom,0px) + 12px)}
.sms-input>div{display:flex;align-items:center;min-height:42px;padding:4px 5px 4px 16px}
.sms-input input{flex:1;min-width:0;border:0;outline:0;background:none;font-size:17px}
.sms .sms-send{width:32px;height:32px;border-radius:50%;background:#007aff;color:#fff;display:grid;place-items:center}
`;
