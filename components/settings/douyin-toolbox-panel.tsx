"use client";
import { useEffect, useState } from "react";
import { loadDouyinDrafts, saveDouyinDrafts, sendDouyinDraft, type DouyinDraft } from "@/lib/douyin-tool";

const FIELDS = [
    ["clientKey", "Client Key"],
    ["clientSecret", "Client Secret"],
    ["redirectUri", "回调地址"],
    ["scope", "权限 scope"],
    ["authorize", "授权地址"],
    ["token", "换取 token 地址"],
    ["videos", "作品列表地址"],
    ["list", "评论列表地址"],
    ["reply", "回复评论地址"],
    ["accessToken", "access_token（可选，填了就不用网页登录）"],
    ["openId", "open_id（和 access_token 一起填）"],
] as const;

/** 接入设置：地址和密钥自己填，留空用默认值 */
function DouyinAccess() {
    const [form, setForm] = useState<Record<string, string>>({});
    const [defaults, setDefaults] = useState<Record<string, string>>({});
    const [state, setState] = useState({ hasSecret: false, loggedIn: false });
    const [note, setNote] = useState("");

    async function load() {
        try {
            const data = await (await fetch("/api/douyin/config", { cache: "no-store" })).json();
            setForm(data.config);
            setDefaults({ ...data.defaults, redirectUri: `${location.origin}/api/douyin/callback` });
            setState({ hasSecret: data.hasSecret, loggedIn: data.loggedIn });
        } catch { setNote("读取设置失败，当前部署可能没有服务端接口"); }
    }
    useEffect(() => { void load(); }, []);

    async function save() {
        setNote("保存中…");
        try {
            const r = await fetch("/api/douyin/config", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(form) });
            const data = await r.json();
            if (!r.ok) return setNote(data.error || "保存失败");
            await load();
            setNote("已保存");
        } catch { setNote("保存失败，请检查网络"); }
    }

    return (
        <>
            <details>
                <summary className="menu-label">接入设置（留空用默认值）</summary>
                <div className="flex flex-col gap-2 pt-2">
                    {FIELDS.map(([key, label]) => (
                        <label key={key} className="menu-desc flex flex-col gap-1">
                            {label}
                            <input
                                className="ui-input"
                                type={key === "clientSecret" || key === "accessToken" ? "password" : "text"}
                                autoComplete="off" autoCapitalize="off" spellCheck={false}
                                value={form[key] || ""}
                                placeholder={key === "clientSecret" && state.hasSecret ? "已保存，留空不改" : defaults[key] || ""}
                                onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))}
                            />
                        </label>
                    ))}
                    <button type="button" className="ui-btn" onClick={save}>保存设置</button>
                </div>
            </details>
            {note && <span className="menu-desc">{note}</span>}
            <a className="menu-label" href="/api/douyin/login">{state.loggedIn ? "重新登录抖音账号" : "登录抖音账号"}</a>
        </>
    );
}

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
            <DouyinAccess />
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
