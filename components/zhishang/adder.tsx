"use client";

import { useState } from "react";

export type Kind = "梗" | "文风" | "预设" | "世界" | "正则";
export type Custom = { kind: Kind; n: string; p: string; to?: string };

export function toRegex(src: string) {
    const m = src.match(/^\/([\s\S]*)\/([a-z]*)$/);
    return m ? new RegExp(m[1], m[2]) : new RegExp(src, "g");
}

export function Adder({ kind, mine, taken, onChange }: { kind: Kind; mine: Custom[]; taken: string[]; onChange: (next: Custom[]) => void }) {
    const [open, setOpen] = useState(false);
    const [n, setN] = useState("");
    const [p, setP] = useState("");
    const [to, setTo] = useState("");
    const [err, setErr] = useState("");
    const regex = kind === "正则";

    function add() {
        const name = n.trim();
        if (!name || !p.trim()) return setErr("名字和内容都要填");
        if (taken.includes(name)) return setErr("这个名字已经有了");
        if (regex) try { toRegex(p); } catch { return setErr("正则写法有误"); }
        onChange([...mine, { kind, n: name, p, to }]);
        setN(""); setP(""); setTo(""); setErr("");
    }

    return (
        <div className="zs-adder">
            <button aria-expanded={open} onClick={() => setOpen(!open)}>
                <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" fill="none" aria-hidden><path d={open ? "M1 6h10" : "M1 6h10M6 1v10"} /></svg>
                {open ? "收起" : `添加${kind}`}
            </button>
            {open && <>
                <input value={n} onChange={e => setN(e.target.value)} placeholder="名字" />
                <textarea rows={2} value={p} onChange={e => setP(e.target.value)} placeholder={regex ? "查找，如 /嘴角勾起/g" : "内容描述"} />
                {regex && <input value={to} onChange={e => setTo(e.target.value)} placeholder="替换为（可留空）" />}
                <div><span role="status">{err}</span><button onClick={add}>存下</button></div>
                {mine.filter(c => c.kind === kind).map(c => (
                    <div key={c.n}><span>{c.n}</span><button onClick={() => onChange(mine.filter(x => x !== c))}>删除</button></div>
                ))}
            </>}
        </div>
    );
}
