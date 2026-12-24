"use client";
import { useState } from "react";
import { loadDouyinDrafts, saveDouyinDrafts, sendDouyinDraft, type DouyinDraft } from "@/lib/douyin-tool";

export function DouyinToolboxPanel({ enabled, onToggle }: { enabled: boolean; onToggle: (on: boolean) => void }) {
    const [drafts, setDrafts] = useState<DouyinDraft[]>(loadDouyinDrafts);
    const [busy, setBusy] = useState("");
    const [message, setMessage] = useState("");
    const update = (next: DouyinDraft[]) => { setDrafts(next); saveDouyinDrafts(next); };

    async function send(d: DouyinDraft) {
        setBusy(d.id); setMessage("");
        try {
            await sendDouyinDraft(d);
            update(loadDouyinDrafts().filter(x => x.id !== d.id));
            setMessage("已发送");
        } catch (err) {
            setMessage(err instanceof Error ? err.message : "发送失败");
        }
        setBusy("");
    }

    return (
        <div className="flex flex-col gap-3">
            <label className="menu-desc"><input type="checkbox" checked={enabled} onChange={e => onToggle(e.target.checked)} /> 允许角色使用</label>
            <a className="menu-label" href="/api/douyin/login">登录抖音账号</a>
            {drafts.length === 0 && <span className="menu-desc">暂无待确认的回复</span>}
            {drafts.map(d => (
                <div key={d.id} className="ui-group-card">
                    <textarea value={d.content} onChange={e => update(drafts.map(x => x.id === d.id ? { ...x, content: e.target.value } : x))} />
                    <button type="button" disabled={!!busy || !d.content.trim()} onClick={() => send(d)}>{busy === d.id ? "发送中…" : "确认发送"}</button>
                    <button type="button" disabled={!!busy} onClick={() => update(drafts.filter(x => x.id !== d.id))}>删除</button>
                </div>
            ))}
            {message && <span className="menu-desc">{message}</span>}
        </div>
    );
}
