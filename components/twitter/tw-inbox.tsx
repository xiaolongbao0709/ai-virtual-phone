"use client";

import { AtSign, Heart, MessageCircle, Quote, Repeat2, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { twitterDb as db } from "@/lib/twitter-db";
import { markRead, sendDm, thread } from "@/lib/twitter-dm";
import { loadNotices } from "@/lib/twitter-notifications";
import { TwitterError } from "@/lib/twitter-service";
import { Empty, LoadError, PageHeader, Avatar, compressImage, shortTime, Skeleton, Tabs, useLive, useTw } from "./tw-ui";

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

function DmImage({ blob }: { blob: Blob }) {
    const [url, setUrl] = useState("");
    useEffect(() => {
        const next = URL.createObjectURL(blob);
        setUrl(next);
        return () => URL.revokeObjectURL(next);
    }, [blob]);
    return url ? <img className="tw-dm-image" src={url} alt="私信图片" /> : null;
}

export function ChatPage({ id }: { id: string }) {
    const { world, accounts, back } = useTw();
    const me = accounts.user.id;
    const [text, setText] = useState("");
    const [failed, setFailed] = useState("");
    const { data, error, retry } = useLive(async () => {
        const other = await db.accounts.get(id);
        return { other: other?.worldId === world.id ? other : undefined, messages: await thread(me, id) };
    }, [id, me]);
    const count = data?.messages.length;
    useEffect(() => { void markRead(me, id); }, [me, id, count]);
    const send = () => sendDm(me, id, text).then(() => { setText(""); setFailed(""); }, e => setFailed(e instanceof TwitterError ? e.message : "发送失败，请重试"));
    const sendImage = async (file?: File) => {
        if (!file) return;
        try {
            const { blob } = await compressImage(file);
            await sendDm(me, id, "", Date.now(), blob);
            setFailed("");
        } catch (e) {
            setFailed(e instanceof TwitterError ? e.message : "图片发送失败，请换一张重试");
        }
    };
    if (error) return <><PageHeader onBack={back} title="私信" /><LoadError retry={retry} /></>;
    if (!data) return <><PageHeader onBack={back} title="私信" /><Skeleton /></>;
    if (!data.other) return <><PageHeader onBack={back} title="私信" /><Empty title="账号不存在" text="它可能属于另一个世界。" /></>;
    return (
        <>
            <PageHeader onBack={back} title={data.other.name} sub={`@${data.other.handle}`} />
            {data.messages.map(m => (
                <div className={`tw-bubble${m.fromId === me ? " is-mine" : ""}`} key={m.id}>
                    {m.image && <DmImage blob={m.image} />}{!(m.image && m.text === "[图片]") && <div>{m.text}</div>}<small>{shortTime(m.createdAt)}{m.fromId === me && m.readAt ? " · 已读" : ""}</small>
                </div>
            ))}
            <label className="tw-btn is-ghost is-small tw-dm-pick">发图片<input type="file" accept="image/*" hidden onChange={e => { void sendImage(e.target.files?.[0]); e.target.value = ""; }} /></label>
            <div className="tw-search"><input aria-label="私信内容" placeholder="发私信" value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) void send(); }} /></div>
            <button type="button" className="tw-btn" disabled={!text.trim()} onClick={() => void send()}>发送</button>
            {failed && <p role="alert" className="tw-section">{failed}</p>}
        </>
    );
}
