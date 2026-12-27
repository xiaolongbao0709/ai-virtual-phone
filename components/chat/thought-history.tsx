"use client";

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { loadChatMessages } from "@/lib/chat-storage";
import { kvGet, kvSet } from "@/lib/kv-db";
import { loadDrafts } from "@/lib/live-draft";
import { LoveArchive } from "./love-archive";
import "./thought-history.css";

const STARS = "thought-stars-v1";

/** 一个聊天里的全部心声：可收藏、搜索、看数值走势 */
export function ThoughtHistory({ sessionId, sender, name, scheme, onClose }: { sessionId: string; sender?: string; name: string; scheme: "light" | "dark"; onClose: () => void }) {
    const [items] = useState(() => loadChatMessages(sessionId).filter(m => m.innerMonologue && m.senderCharacterId === sender));
    const [drafts] = useState(loadDrafts);
    const [stars, setStars] = useState<string[]>(() => { try { return JSON.parse(kvGet(STARS) || "[]"); } catch { return []; } });
    const [onlyStarred, setOnlyStarred] = useState(false);
    const [query, setQuery] = useState("");

    // 长按标题打开或收起恋爱档案
    const [showLove, setShowLove] = useState(false);
    const holdTimer = useRef(0);
    const endHold = () => window.clearTimeout(holdTimer.current);

    const toggle = (id: string) => {
        const next = stars.includes(id) ? stars.filter(s => s !== id) : [...stars, id];
        setStars(next);
        kvSet(STARS, JSON.stringify(next));
    };

    // 每项数值最近 30 次的走势
    const trends = new Map<string, number[]>();
    for (const m of items) for (const v of m.freshStateValues ?? m.stateValues ?? []) trends.set(v.name, [...(trends.get(v.name) ?? []), v.value].slice(-30));

    const shown = items.filter(m => (!onlyStarred || stars.includes(m.id)) && m.innerMonologue!.includes(query.trim())).reverse();

    return createPortal(
        <div className="th" data-scheme={scheme} role="dialog" aria-label={`${name}的心声记录`} onClick={e => e.stopPropagation()}>
            <header>
                <button type="button" className="th-back" aria-label="返回" onClick={onClose}>‹</button>
                <h2 className="th-title" onContextMenu={e => e.preventDefault()} onPointerUp={endHold} onPointerLeave={endHold} onPointerCancel={endHold}
                    onPointerDown={() => { endHold(); holdTimer.current = window.setTimeout(() => setShowLove(v => !v), 600); }}>{name}的心声</h2>
                <button type="button" aria-pressed={onlyStarred} onClick={() => setOnlyStarred(!onlyStarred)}>{onlyStarred ? "看全部" : "看收藏"}</button>
            </header>
            {showLove && <LoveArchive storageKey={`love-days-v1:${sessionId}:${sender ?? ""}`} messages={loadChatMessages(sessionId).filter(m => m.role === "user" || m.senderCharacterId === sender)} />}
            {[...trends].some(([, v]) => v.length > 1) && <section className="th-trends">
            {[...trends].filter(([, values]) => values.length > 1).map(([label, values]) => (
                <div className="th-trend" key={label}>
                    <span>{label}</span>
                    <svg viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
                        <polyline points={values.map((v, i) => `${(i / (values.length - 1)) * 100},${22 - Math.max(0, Math.min(100, v)) / 5}`).join(" ")} />
                    </svg>
                    <b>{Math.round(values[values.length - 1])}</b>
                </div>
            ))}
            </section>}
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索心声" aria-label="搜索心声" />
            {shown.length === 0 && <p className="th-empty">{onlyStarred ? "还没有收藏。点一条心声右上角的「收藏」。" : "没有找到心声。"}</p>}
            {shown.map(m => (
                <article key={m.id}>
                    <div className="th-meta">
                        <time>{new Date(m.createdAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</time>
                        <button type="button" aria-pressed={stars.includes(m.id)} onClick={() => toggle(m.id)}>{stars.includes(m.id) ? "已收藏" : "收藏"}</button>
                    </div>
                    <p>{m.innerMonologue}</p>
                    {m.content && <blockquote>说出口的：{m.content}</blockquote>}
                    {drafts[m.id]?.map((d, i) => <del key={i}>{d}</del>)}
                </article>
            ))}
        </div>,
        document.body,
    );
}
