"use client";

// 心声面板里的隐藏恋爱档案：按聊天记录统计

import { useState } from "react";
import { kvGet, kvSet } from "@/lib/kv-db";
import type { ChatMessage } from "@/lib/chat-storage";

const TOPICS = ["牵手", "拥抱", "熬夜", "吃醋", "想你", "约会"];
const day = (time: string | number) => new Date(time).toLocaleDateString("zh-CN");

type Anniversary = { name: string; date: string };

function describe(date: string): string {
    const [y, m, d] = date.split("-").map(Number);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diff = (a: Date, b: Date) => Math.round((a.getTime() - b.getTime()) / 86_400_000);
    const start = new Date(y, m - 1, d);
    if (start > today) return `还有 ${diff(start, today)} 天`;
    let next = new Date(now.getFullYear(), m - 1, d);
    if (next < today) next = new Date(now.getFullYear() + 1, m - 1, d);
    const left = diff(next, today);
    return `已过 ${diff(today, start)} 天，${left ? `距下次 ${left} 天` : "就是今天"}`;
}

function Anniversaries({ storageKey }: { storageKey: string }) {
    const [list, setList] = useState<Anniversary[]>(() => { try { return JSON.parse(kvGet(storageKey) || "[]"); } catch { return []; } });
    const [name, setName] = useState("");
    const [date, setDate] = useState("");
    const save = (next: Anniversary[]) => { setList(next); kvSet(storageKey, JSON.stringify(next)); };
    return (
        <>
            <h3>纪念日</h3>
            {list.map((a, i) => (
                <div className="th-day" key={`${a.name}-${a.date}-${i}`}>
                    <span>{a.name}（{a.date}）<small>{describe(a.date)}</small></span>
                    <button type="button" aria-label={`删除${a.name}`} onClick={() => save(list.filter((_, n) => n !== i))}>删除</button>
                </div>
            ))}
            <div className="th-day-form">
                <input value={name} onChange={e => setName(e.target.value)} placeholder="名称，如：在一起" aria-label="纪念日名称" />
                <input type="date" value={date} onChange={e => setDate(e.target.value)} aria-label="纪念日日期" />
                <button type="button" disabled={!name.trim() || !date} onClick={() => { save([...list, { name: name.trim(), date }]); setName(""); setDate(""); }}>添加</button>
            </div>
        </>
    );
}

export function LoveArchive({ messages, storageKey }: { messages: ChatMessage[]; storageKey: string }) {
    const first = messages[0];
    const date = messages.find(m => m.content?.includes("约会"));
    const days = first ? Math.floor((Date.now() - new Date(first.createdAt).getTime()) / 86_400_000) + 1 : 0;
    return (
        <article className="th-love">
            <h3>恋爱档案</h3>
            <dl>
                <dt>第一次聊天</dt><dd>{first ? day(first.createdAt) : "还没有"}</dd>
                <dt>认识天数</dt><dd>{days}</dd>
                <dt>第一次聊到约会</dt><dd>{date ? day(date.createdAt) : "还没有"}</dd>
                {TOPICS.map(word => [
                    <dt key={word}>聊到「{word}」</dt>,
                    <dd key={`${word}-n`}>{messages.filter(m => m.content?.includes(word)).length} 次</dd>,
                ])}
            </dl>
            <Anniversaries storageKey={storageKey} />
        </article>
    );
}
