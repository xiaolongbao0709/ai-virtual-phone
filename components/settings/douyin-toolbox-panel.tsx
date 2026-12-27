"use client";
import { useEffect, useState } from "react";
import { Input, Textarea, Toggle } from "@/components/ui/form";
import { loadDouyinDrafts, saveDouyinDrafts, sendDouyinDraft, type DouyinDraft } from "@/lib/douyin-tool";

const BASIC = [
    ["clientKey", "Client Key"],
    ["clientSecret", "Client Secret"],
] as const;
const ADVANCED = [
    ["redirectUri", "回调地址"],
    ["scope", "权限 scope"],
    ["authorize", "授权地址"],
    ["token", "换取 token 地址"],
    ["videos", "作品列表地址"],
    ["list", "评论列表地址"],
    ["reply", "回复评论地址"],
    ["accessToken", "access_token（填了就不用扫码）"],
    ["openId", "open_id（和 access_token 一起填）"],
] as const;

/** 抖音登录：填密钥 → 扫码授权；跳到别的浏览器时可粘贴回调地址完成 */
function DouyinAccess() {
    const [form, setForm] = useState<Record<string, string>>({});
    const [defaults, setDefaults] = useState<Record<string, string>>({});
    const [state, setState] = useState({ hasSecret: false, loggedIn: false });
    const [pasted, setPasted] = useState("");
    const [link, setLink] = useState("");
    const [note, setNote] = useState("");
    const [busy, setBusy] = useState(false);

    async function load() {
        try {
            const data = await (await fetch("/api/douyin/config", { cache: "no-store" })).json();
            setForm(data.config);
            setDefaults({ ...data.defaults, redirectUri: `${location.origin}/api/douyin/callback` });
            setState({ hasSecret: data.hasSecret, loggedIn: data.loggedIn });
        } catch { setNote("读取设置失败，当前部署可能没有服务端接口"); }
    }
    // 从授权页切回来时刷新登录状态
    useEffect(() => {
        void load();
        const back = () => { if (!document.hidden) void fetch("/api/douyin/config", { cache: "no-store" }).then(r => r.json()).then(d => setState({ hasSecret: d.hasSecret, loggedIn: d.loggedIn })).catch(() => {}); };
        document.addEventListener("visibilitychange", back);
        return () => document.removeEventListener("visibilitychange", back);
    }, []);

    async function call(url: string, init?: RequestInit) {
        const r = await fetch(url, init);
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || "请求失败");
        return data;
    }
    const post = (url: string, body: object) => call(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    async function run(task: () => Promise<void>) {
        setBusy(true); setNote("");
        try { await task(); } catch (err) { setNote(err instanceof Error ? err.message : "请检查网络"); }
        setBusy(false);
    }
    const save = () => post("/api/douyin/config", form);

    const field = ([key, label]: readonly [string, string]) => (
        <label key={key} className="menu-desc flex flex-col gap-1">
            {label}
            <Input
                type={key === "clientSecret" || key === "accessToken" ? "password" : "text"}
                autoComplete="off" autoCapitalize="off" spellCheck={false}
                value={form[key] || ""}
                placeholder={key === "clientSecret" && state.hasSecret ? "已保存，留空不改" : defaults[key] || ""}
                onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))}
            />
        </label>
    );

    const callbackUrl = form.redirectUri || defaults.redirectUri || "";

    return (
        <>
            <details className="ui-group-card">
                <summary className="menu-label cursor-pointer">Client Key 怎么获取</summary>
                <span className="menu-desc">1. 打开抖音开放平台，注册并完成实名认证（或企业认证）。</span>
                <a className="ui-link-btn self-start" href="https://developer.open-douyin.com/" target="_blank" rel="noreferrer">打开抖音开放平台</a>
                <span className="menu-desc">2. 右上角控制台 → 我的应用 → 网站应用，创建应用并等审核通过。</span>
                <span className="menu-desc">3. 在“应用信息”里复制 Client Key 和 Client Secret，填到下面。</span>
                <span className="menu-desc">4. 在“授权回调”里添加下面这个完整地址。</span>
                <Input readOnly value={callbackUrl} aria-label="回调地址" onFocus={e => e.target.select()} />
                <button type="button" className="ui-btn ui-btn-outline" disabled={!callbackUrl}
                    onClick={() => run(async () => {
                        try { await navigator.clipboard.writeText(callbackUrl); } catch { throw new Error("复制失败，请长按上面的地址复制"); }
                        setNote("回调地址已复制");
                    })}>
                    复制回调地址
                </button>
                <span className="menu-desc">评论权限需要在应用里另外申请，不一定对个人开放。</span>
            </details>

            <div className="ui-group-card">
                <div className="flex items-center justify-between gap-3">
                    <span className="menu-label">抖音账号</span>
                    <span className="ui-badge">{state.loggedIn ? "已登录" : "未登录"}</span>
                </div>
                {BASIC.map(field)}
                <button type="button" className="ui-btn ui-btn-primary" disabled={busy}
                    onClick={() => run(async () => { await save(); location.href = "/api/douyin/login"; })}>
                    {state.loggedIn ? "重新扫码登录" : "扫码登录"}
                </button>
                <span className="menu-desc">抖音网页授权只支持扫码，授权页最好开在另一台设备上。</span>
                {state.loggedIn && (
                    <button type="button" className="ui-link-btn self-center" data-variant="muted" disabled={busy}
                        onClick={() => run(async () => { await call("/api/douyin/config", { method: "DELETE" }); await load(); setNote("已退出登录"); })}>
                        退出登录
                    </button>
                )}
            </div>

            <details className="ui-group-card">
                <summary className="menu-label cursor-pointer">在别的设备或浏览器授权</summary>
                <span className="menu-desc">复制授权链接，在那边打开并扫码。跳回来的页面提示没完成时，把它的完整地址粘到这里。10 分钟内有效。</span>
                <button type="button" className="ui-btn ui-btn-outline" disabled={busy}
                    onClick={() => run(async () => {
                        await save();
                        const { url } = await call("/api/douyin/login?format=json", { cache: "no-store" });
                        setLink(url);
                        await navigator.clipboard?.writeText(url).then(() => setNote("授权链接已复制"), () => {});
                    })}>
                    复制授权链接
                </button>
                {link && <Input readOnly value={link} aria-label="授权链接" onFocus={e => e.target.select()} />}
                <Input value={pasted} placeholder="粘贴回调地址" autoCapitalize="off" spellCheck={false} onChange={e => setPasted(e.target.value)} />
                <button type="button" className="ui-btn ui-btn-primary" disabled={busy || !pasted.trim()}
                    onClick={() => run(async () => { await post("/api/douyin/callback", { url: pasted }); setPasted(""); setLink(""); await load(); setNote("登录成功"); })}>
                    完成登录
                </button>
            </details>

            <details className="ui-group-card">
                <summary className="menu-label cursor-pointer">高级设置（留空用默认值）</summary>
                {ADVANCED.map(field)}
                <button type="button" className="ui-btn ui-btn-outline" disabled={busy}
                    onClick={() => run(async () => { await save(); await load(); setNote("已保存"); })}>
                    保存设置
                </button>
            </details>
            {note && <span className="menu-desc" role="status">{note}</span>}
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
            <div className="flex items-center justify-between gap-3">
                <span className="menu-label">允许角色使用</span>
                <Toggle className="flex-none" checked={enabled} onChange={onToggle} />
            </div>
            <DouyinAccess />
            {drafts.length === 0 && <span className="menu-desc">暂无待确认的回复</span>}
            {drafts.map(d => (
                <div key={d.id} className="ui-group-card">
                    <Textarea value={d.content} onChange={e => update(drafts.map(x => x.id === d.id ? { ...x, content: e.target.value } : x))} />
                    <button type="button" className="ui-btn ui-btn-primary" disabled={!!busy || !d.content.trim()} onClick={() => send(d)}>{busy === d.id ? "发送中…" : "确认发送"}</button>
                    <button type="button" className="ui-link-btn self-center" data-variant="muted" disabled={!!busy} onClick={() => update(drafts.filter(x => x.id !== d.id))}>删除</button>
                </div>
            ))}
            {message && <span className="menu-desc">{message}</span>}
        </div>
    );
}
