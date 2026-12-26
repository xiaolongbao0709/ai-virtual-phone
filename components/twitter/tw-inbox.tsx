"use client";

import { AtSign, Heart, MessageCircle, Quote, Repeat2, UserRound } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, ChevronLeft, ImagePlus } from "lucide-react";
import { SessionCustomCSS } from "@/components/ui/session-custom-css";
import { loadChatBackgroundUrl } from "@/lib/chat-background";
import { buildBubbleCss } from "@/lib/chat-bubble-theme";
import { getChatPrefs } from "@/lib/chat-prefs";
import { loadChatSessions } from "@/lib/chat-storage";
import { chatBubbleCSS } from "@/lib/nine-patch";
import "@/components/chat/chat-classic.css";
import { twitterDb as db } from "@/lib/twitter-db";
import { markRead, sendDm, thread } from "@/lib/twitter-dm";
import { loadNotices } from "@/lib/twitter-notifications";
import { TwitterError } from "@/lib/twitter-service";
import { Empty, LoadError, PageHeader, Avatar, compressImage, shortTime, Skeleton, MediaView, Tabs, useLive, useTw } from "./tw-ui";

const LABEL = { like: "赞了你的推文", repost: "转发了你的推文", reply: "回复了你", quote: "引用了你", mention: "提到了你", follow: "关注了你" };

const ICON = { like: <Heart size={24} />, repost: <Repeat2 size={24} />, reply: <MessageCircle size={24} />, quote: <Quote size={24} />, mention: <AtSign size={24} />, follow: <UserRound size={24} /> };

export function NotificationsPage({ root }: { root?: boolean }) {
    const { world, viewer, push, back } = useTw();
    const [only, setOnly] = useState<"all" | "mention">("all");
    const { data, error, retry } = useLive(async () => {
        const notices = await loadNotices(world, viewer.id);
        const people = await db.accounts.bulkGet(notices.map(n => n.fromId));
        return notices.map((n, i) => ({ ...n, who: people[i], name: people[i]?.name ?? "已删除账号" }));
    }, [world.id, viewer.id]);
    useEffect(() => () => { localStorage.setItem(`tw-seen:${viewer.id}`, String(Date.now())); }, [viewer.id]);
    return (
        <>
            <PageHeader onBack={root ? undefined : back} title="通知" />
            <Tabs<"all" | "mention"> items={[["all", "全部"], ["mention", "提及"]]} value={only} onChange={setOnly} />
            {error ? <LoadError retry={retry} /> : !data ? <Skeleton /> : data.some(n => only === "all" || n.kind === "mention" || n.kind === "reply") ? data.filter(n => only === "all" || n.kind === "mention" || n.kind === "reply").map(n => (
                <button type="button" className="tw-row" key={n.key} onClick={() => push(n.postId ? { page: "thread", id: n.postId } : { page: "profile", id: n.fromId })}>
                    <i className={`tw-row-icon is-${n.kind}`}>{ICON[n.kind]}</i>
                    <span className="tw-row-body">
                        {n.who && <Avatar account={n.who} size={32} />}
                        <span><b>{n.name}</b> {LABEL[n.kind]}<time> · {shortTime(n.at)}</time></span>
                        {n.text && <small>{n.text}</small>}
                    </span>
                </button>
            )) : <Empty title="还没有通知" text="有人和你互动后会出现在这里。" />}
        </>
    );
}

export function MessagesPage({ root }: { root?: boolean }) {
    const { world, accounts, push, back } = useTw();
    const me = accounts.user.id;
    const [box, setBox] = useState<"main" | "request">("main");
    const [q, setQ] = useState("");
    const { data, error, retry } = useLive(async () => {
        const all = (await db.messages.where("worldId").equals(world.id).toArray()).filter(m => m.fromId === me || m.toId === me).sort((a, b) => b.createdAt - a.createdAt);
        const ids = [...new Set([accounts.char.id, ...all.map(m => m.fromId === me ? m.toId : m.fromId)])];
        const followed = new Set((await db.follows.where("fromId").equals(me).toArray()).map(f => f.toId));
        const blocked = new Set([...(await db.blocks.where("fromId").equals(me).toArray()).map(b => b.toId), ...(await db.blocks.where("toId").equals(me).toArray()).map(b => b.fromId)]);
        return (await db.accounts.bulkGet(ids)).flatMap(a => a && !blocked.has(a.id) ? [{ a, request: a.id !== accounts.char.id && !followed.has(a.id) && !all.some(m => m.fromId === me && m.toId === a.id), texts: all.filter(m => m.fromId === a.id || m.toId === a.id).map(m => m.text), last: all.find(m => m.fromId === a.id || m.toId === a.id), unread: all.filter(m => m.fromId === a.id && !m.readAt).length }] : []);
    }, [world.id]);
    return (
        <>
            <PageHeader onBack={root ? undefined : back} title="私信" sub={`@${accounts.user.handle}`} />
            <Tabs<"main" | "request"> items={[["main", "收件箱"], ["request", `消息请求${data?.some(r => r.request) ? `（${data.filter(r => r.request).length}）` : ""}`]]} value={box} onChange={setBox} />
            <div className="tw-list-new"><input aria-label="搜索私信" placeholder="搜索姓名或消息" value={q} onChange={e => setQ(e.target.value)} /></div>
            {error ? <LoadError retry={retry} /> : !data ? <Skeleton /> : data.filter(r => q.trim() ? [r.a.name, r.a.handle, ...r.texts].some(t => t.toLowerCase().includes(q.trim().toLowerCase())) : r.request === (box === "request")).map(({ a, last, unread }) => (
                <button type="button" className="tw-row" key={a.id} onClick={() => push({ page: "chat", id: a.id })}>
                    <Avatar account={a} size={48} />
                    <span className="tw-row-body">
                        <span className="tw-row-head"><b>{a.name}</b><small>@{a.handle}</small>{last && <time>{shortTime(last.createdAt)}</time>}</span>
                        <small className={unread ? "is-unread" : ""}>{last ? `${last.fromId === me ? "你：" : ""}${last.text}` : "还没有聊过，打个招呼吧"}</small>
                    </span>
                    {unread > 0 && <em className="tw-row-count">{unread}</em>}
                </button>
            ))}
        </>
    );
}

export function ChatPage({ id }: { id: string }) {
    const { world, accounts, back, push, toast } = useTw();
    const me = accounts.user.id;
    const [text, setText] = useState("");
    const [failed, setFailed] = useState("");
    const [wallpaper, setWallpaper] = useState<string | null>(null);
    const body = useRef<HTMLDivElement>(null);
    const { data, error, retry } = useLive(async () => {
        const other = await db.accounts.get(id);
        return { other: other?.worldId === world.id ? other : undefined, messages: await thread(me, id) };
    }, [id, me]);
    const count = data?.messages.length;
    useEffect(() => { void markRead(me, id); }, [me, id, count]);
    useEffect(() => { body.current?.scrollTo({ top: body.current.scrollHeight }); }, [count]);

    // 和这个角色的聊天室共用美化：气泡预设、点九气泡、自定义 CSS、聊天背景
    const characterId = data?.other?.characterId;
    const session = useMemo(() => characterId ? loadChatSessions().find(s => !s.isGroup && s.contactId === characterId) : undefined, [characterId]);
    useEffect(() => {
        let gone = false;
        setWallpaper(null);
        if (session?.backgroundImage) void loadChatBackgroundUrl(session.backgroundImage).then(url => { if (!gone) setWallpaper(url); });
        return () => { gone = true; };
    }, [session?.backgroundImage]);

    const send = (image?: Blob) => sendDm(me, id, image ? "" : text, Date.now(), image).then(
        () => { if (!image) setText(""); setFailed(""); },
        e => setFailed(e instanceof TwitterError ? e.message : "发送失败，请重试"));
    async function pick(file?: File) {
        if (!file) return;
        try { await send((await compressImage(file)).blob); }
        catch { toast("无法读取这张图片"); }
    }

    if (error) return <><PageHeader onBack={back} title="私信" /><LoadError retry={retry} /></>;
    if (!data) return <><PageHeader onBack={back} title="私信" /><Skeleton /></>;
    const other = data.other;
    if (!other) return <><PageHeader onBack={back} title="私信" /><Empty title="账号不存在" text="它可能属于另一个世界。" /></>;
    const bubbleCSS = session ? buildBubbleCss(getChatPrefs(session.id), `.session-${session.id}`) : "";
    return (
        <div className={`${session ? `session-${session.id} ` : ""}chat-room-wrapper chat-classic page-shell tw-dm`}
            style={wallpaper ? { backgroundImage: `url("${wallpaper}")`, backgroundSize: "cover", backgroundPosition: "center" } : undefined}
            {...(wallpaper ? { "data-has-bg-image": "" } : {})}>
            {bubbleCSS && <style dangerouslySetInnerHTML={{ __html: bubbleCSS }} />}
            <style dangerouslySetInnerHTML={{ __html: chatBubbleCSS() }} />
            {session?.customCSS && <SessionCustomCSS css={session.customCSS} scope={`.session-${session.id}`} />}
            <header className="page-header" data-ui="header">
                <div className="page-header-safe-area" />
                <div className="page-header-content">
                    <button className="page-back-btn" type="button" onClick={back} aria-label="返回"><ChevronLeft size={24} strokeWidth={1.5} /></button>
                    <span className="page-title" onClick={() => push({ page: "profile", id: other.id })}>
                        <span className="chat-classic-avatar"><Avatar account={other} size={56} /></span>
                        <span className="chat-classic-name">{other.name}</span>
                    </span>
                    <span />
                </div>
            </header>
            <div className="page-body" data-ui="body" ref={body}>
                {data.messages.map((m, i) => {
                    const mine = m.fromId === me, prev = data.messages[i - 1], next = data.messages[i + 1];
                    const gap = !prev || m.createdAt - prev.createdAt > 5 * 60_000;
                    const joined = !gap && prev.fromId === m.fromId;
                    const tail = !next || next.fromId !== m.fromId || next.createdAt - m.createdAt > 5 * 60_000;
                    const role = mine ? "user" : "assistant";
                    return (
                        <Fragment key={m.id}>
                            {gap && <div className="chat-sys-msg tw-dm-time">{shortTime(m.createdAt)}</div>}
                            <div className="chat-msg-wrapper" data-role={role} {...(joined ? { "data-consecutive": "" } : {})} {...(tail ? { "data-tail": "" } : {})}>
                                <div className={`chat-msg-content-wrap tw-dm-col${mine ? " is-mine" : ""}`}>
                                    {m.image
                                        ? <div className={`chat-bubble-role-${role} chat-bubble-media tw-dm-image`}><MediaView media={{ kind: "image", blob: m.image }} /></div>
                                        : <div className={`chat-bubble-role-${role} rounded-md break-words`} data-ui={mine ? "bubble-user" : "bubble-bot"}>{m.text}</div>}
                                    {mine && !next && m.readAt ? <small>已读</small> : null}
                                </div>
                            </div>
                        </Fragment>
                    );
                })}
            </div>
            <div className="chat-input-bar" data-ui="input">
                {failed && <p role="alert" className="tw-form-error">{failed}</p>}
                <div className="chat-classic-row">
                    <label className="chat-classic-plus" aria-label="发图片"><ImagePlus size={22} strokeWidth={1.7} /><input type="file" accept="image/*" hidden onChange={e => { void pick(e.target.files?.[0]); e.target.value = ""; }} /></label>
                    <div className="chat-classic-box">
                        <div className="chat-classic-line">
                            <textarea className="chat-input-textarea" rows={1} aria-label="私信内容" placeholder="发私信" value={text} onChange={e => setText(e.target.value)}
                                onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (text.trim()) void send(); } }} />
                            <div className="chat-input-actions">
                                <button type="button" className="ui-bare-btn chat-classic-send" aria-label="发送" disabled={!text.trim()} onClick={() => void send()}><ArrowUp size={20} /></button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
