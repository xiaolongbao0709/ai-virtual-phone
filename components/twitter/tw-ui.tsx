"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { liveQuery } from "dexie";
import { ArrowLeft } from "lucide-react";
import type { TwAccount, TwMedia, TwWorld } from "@/lib/twitter-types";
import type { PeopleKind } from "@/lib/twitter-queries";

export type TwRoute =
    | { page: "thread"; id: string }
    | { page: "profile"; id: string }
    | { page: "people"; kind: PeopleKind; id: string }
    | { page: "search"; q: string }
    | { page: "community"; id?: string }
    | { page: "model" }
    | { page: "lore" } | { page: "stats" } | { page: "events" } | { page: "lists" } | { page: "list"; id: string }
    | { page: "daily" } | { page: "submissions" }
    | { page: "notifications" } | { page: "messages" } | { page: "chat"; id: string }
    | { page: "edit"; id: string }
    | { page: "agent"; id: string } | { page: "ai" } | { page: "npcs" }
    | { page: "bookmarks" } | { page: "drafts" } | { page: "worlds" } | { page: "create" } | { page: "settings" };

export type ComposeOptions = { replyToId?: string; quoteOfId?: string; draftId?: string; text?: string };
export type TwTheme = "dark" | "light";

export type TwContextValue = {
    world: TwWorld;
    accounts: { user: TwAccount; char: TwAccount; couple: TwAccount };
    /** 当前正在使用的账号：User 个人账号或情侣账号 */
    viewer: TwAccount;
    setViewer: (id: string) => void;
    theme: TwTheme;
    setTheme: (theme: TwTheme) => void;
    switchWorld: (id: string) => void;
    push: (route: TwRoute) => void;
    back: () => void;
    exit: () => void;
    compose: (options?: ComposeOptions) => void;
    openSheet: (node: ReactNode) => void;
    closeSheet: () => void;
    toast: (text: string) => void;
    /** 执行写操作并把失败原因告诉用户；成功返回 true */
    run: (action: () => Promise<unknown>, done?: string) => Promise<boolean>;
};

export const TwContext = createContext<TwContextValue | null>(null);
export function useTw(): TwContextValue {
    const value = useContext(TwContext);
    if (!value) throw new Error("TwContext missing");
    return value;
}

/** 订阅 IndexedDB 查询：相关数据一变（包括后台写入）就自动刷新 */
export function useLive<T>(query: () => Promise<T>, deps: unknown[]): { data?: T; error: boolean; retry: () => void } {
    const [state, setState] = useState<{ data?: T; error: boolean }>({ error: false });
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        const sub = liveQuery(query).subscribe({
            next: data => setState({ data, error: false }),
            error: err => { console.warn("[Twitter] query failed", err); setState(s => ({ ...s, error: true })); },
        });
        return () => sub.unsubscribe();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [...deps, attempt]);
    const retry = useCallback(() => { setState(s => ({ ...s, error: false })); setAttempt(n => n + 1); }, []);
    return { ...state, retry };
}

// ── 视觉小件 ──

export function TwMark({ size = 26 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden>
            <circle cx="10.5" cy="14" r="7" /><circle cx="17.5" cy="14" r="7" />
        </svg>
    );
}

function Face({ account }: { account: Pick<TwAccount, "name" | "avatarUrl"> }) {
    const [broken, setBroken] = useState(false);
    useEffect(() => setBroken(false), [account.avatarUrl]);
    return account.avatarUrl && !broken
        ? <img src={account.avatarUrl} alt="" onError={() => setBroken(true)} />
        : <span>{Array.from(account.name)[0] ?? "·"}</span>;
}

export function Avatar({ account, size = 42 }: { account: TwAccount; size?: number }) {
    const tw = useContext(TwContext);
    const pair = account.kind === "couple" && !account.avatarUrl && tw?.accounts.couple.id === account.id ? tw.accounts : null;
    return (
        <span className={`tw-avatar${pair ? " is-pair" : ""}`} style={{ width: size, height: size, fontSize: size * 0.42 }}>
            {pair ? <><i><Face account={pair.user} /></i><i><Face account={pair.char} /></i></> : <Face account={account} />}
        </span>
    );
}

export function PageHeader({ title, sub, onBack, right }: { title: ReactNode; sub?: ReactNode; onBack?: () => void; right?: ReactNode }) {
    return (
        <header className="tw-header">
            {onBack ? <button type="button" className="tw-icon-btn" aria-label="返回" onClick={onBack}><ArrowLeft size={21} /></button> : <span className="tw-header-pad" />}
            <div className="tw-header-title"><h1>{title}</h1>{sub ? <small>{sub}</small> : null}</div>
            {right}
        </header>
    );
}

export function Tabs<T extends string>({ items, value, onChange }: { items: [T, string][]; value: T; onChange: (v: T) => void }) {
    return (
        <div className="tw-tabs" role="tablist">
            {items.map(([id, label]) => (
                <button type="button" key={id} role="tab" aria-selected={id === value} onClick={() => onChange(id)}><span>{label}</span></button>
            ))}
        </div>
    );
}

export function Skeleton({ rows = 5 }: { rows?: number }) {
    return (
        <div aria-busy="true" aria-label="加载中">
            {Array.from({ length: rows }, (_, i) => (
                <div className="tw-skeleton" key={i}><b /><div><i style={{ width: "38%" }} /><i /><i style={{ width: `${55 + (i * 17) % 35}%` }} /></div></div>
            ))}
        </div>
    );
}

export function Empty({ title, text, action }: { title: string; text?: ReactNode; action?: ReactNode }) {
    return <div className="tw-empty"><h2>{title}</h2>{text ? <p>{text}</p> : null}{action}</div>;
}

export function LoadError({ retry }: { retry: () => void }) {
    return <Empty title="没能读取内容" text="本地数据库暂时没有响应，数据没有丢失。" action={<button type="button" className="tw-btn" onClick={retry}>重试</button>} />;
}

export function Sheet({ onClose, children, label }: { onClose: () => void; children: ReactNode; label: string }) {
    return (
        <div className="tw-scrim" onClick={onClose}>
            <div className="tw-sheet" role="dialog" aria-modal="true" aria-label={label} onClick={e => e.stopPropagation()}>
                <span className="tw-sheet-grip" />{children}
            </div>
        </div>
    );
}

export function SheetItem({ icon, children, onClick, danger, hint }: { icon?: ReactNode; children: ReactNode; onClick: () => void; danger?: boolean; hint?: ReactNode }) {
    return (
        <button type="button" className={`tw-sheet-item${danger ? " is-danger" : ""}`} onClick={onClick}>
            {icon}<span>{children}{hint ? <small>{hint}</small> : null}</span>
        </button>
    );
}

export function ConfirmSheet({ title, text, action, onConfirm }: { title: string; text: string; action: string; onConfirm: () => void }) {
    const { closeSheet } = useTw();
    return (
        <div className="tw-confirm">
            <h2>{title}</h2><p>{text}</p>
            <button type="button" className="tw-btn is-danger" onClick={() => { closeSheet(); onConfirm(); }}>{action}</button>
            <button type="button" className="tw-btn is-ghost" onClick={closeSheet}>取消</button>
        </div>
    );
}

/** #话题 @账号 链接 可点击 */
export function RichText({ text, onTag, onMention }: { text: string; onTag: (tag: string) => void; onMention: (handle: string) => void }) {
    const parts = useMemo(() => text.split(/(https?:\/\/[^\s<>"'，。！？）]+|[#＃][\p{L}\p{N}_]{1,50}|@[A-Za-z0-9_]{3,20})/gu), [text]);
    return (
        <>
            {parts.map((part, i) => {
                if (i % 2 === 0) return part;
                if (part.startsWith("http")) return <a key={i} href={part} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>{part.replace(/^https?:\/\//, "")}</a>;
                return <button key={i} type="button" className="tw-link" onClick={e => { e.stopPropagation(); if (part[0] === "@") onMention(part.slice(1)); else onTag(part.slice(1)); }}>{part}</button>;
            })}
        </>
    );
}

export function useBlobUrl(blob: Blob | undefined): string | undefined {
    const [url, setUrl] = useState<string>();
    useEffect(() => {
        if (!blob) { setUrl(undefined); return; }
        const next = URL.createObjectURL(blob);
        setUrl(next);
        return () => URL.revokeObjectURL(next);
    }, [blob]);
    return url;
}

export function MediaView({ media, controls }: { media: Pick<TwMedia, "blob" | "kind">; controls?: boolean }) {
    const url = useBlobUrl(media.blob);
    if (!url) return <span className="tw-media-wait" />;
    return media.kind === "video"
        ? <video src={url} controls={controls} playsInline preload="metadata" onClick={e => e.stopPropagation()} />
        : <img src={url} alt="" />;
}

export function Lightbox({ items, index, onClose }: { items: TwMedia[]; index: number; onClose: () => void }) {
    const [at, setAt] = useState(index);
    // 挂到 App 根节点：留在可滚动的页面层里会被裁切，也会跟着滚动
    const host = document.querySelector(".tw-app");
    if (!host) return null;
    return createPortal(
        <div className="tw-lightbox" role="dialog" aria-modal="true" aria-label="查看媒体">
            <button type="button" className="tw-icon-btn" aria-label="关闭" onClick={onClose}><ArrowLeft size={22} /></button>
            <div className="tw-lightbox-stage" onClick={() => items.length > 1 ? setAt((at + 1) % items.length) : onClose()}>
                <MediaView key={items[at].id} media={items[at]} controls />
            </div>
            {items.length > 1 && <p>{at + 1} / {items.length}，点按看下一张</p>}
        </div>,
        host,
    );
}

// ── 时间与数字 ──

export function shortTime(at: number): string {
    const diff = Date.now() - at;
    if (diff < 60_000) return "刚刚";
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分钟`;
    if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}小时`;
    const d = new Date(at);
    const day = `${d.getMonth() + 1}月${d.getDate()}日`;
    return d.getFullYear() === new Date().getFullYear() ? day : `${d.getFullYear()}年${day}`;
}
export const fullTime = (at: number) => new Date(at).toLocaleString("zh-CN", { year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" });
export const count = (n: number) => n >= 10_000 ? `${(n / 10_000).toFixed(1).replace(/\.0$/, "")}万` : String(n);

// ── 图片处理 ──

async function draw(file: Blob, width: number, height: number, cover: boolean): Promise<HTMLCanvasElement> {
    const img = await createImageBitmap(file);
    const scale = cover ? Math.max(width / img.width, height / img.height) : Math.min(1, width / img.width, height / img.height);
    const canvas = document.createElement("canvas");
    canvas.width = cover ? width : Math.max(1, Math.round(img.width * scale));
    canvas.height = cover ? height : Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const w = img.width * scale, h = img.height * scale;
    ctx.drawImage(img, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    img.close();
    return canvas;
}

export async function cropToDataUrl(file: Blob, width: number, height: number): Promise<string> {
    return (await draw(file, width, height, true)).toDataURL("image/jpeg", 0.85);
}

export async function compressImage(file: File): Promise<{ blob: Blob; width: number; height: number }> {
    if (file.type === "image/gif" && file.size < 8 * 1024 * 1024) {
        const img = await createImageBitmap(file);
        return { blob: file, width: img.width, height: img.height };
    }
    const canvas = await draw(file, 2048, 2048, false);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.86));
    if (!blob) throw new Error("image encode failed");
    return { blob, width: canvas.width, height: canvas.height };
}
