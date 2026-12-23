"use client";

import { useEffect, useState } from "react";
import { twitterDb as db } from "@/lib/twitter-db";
import { markRead, sendDm, thread } from "@/lib/twitter-dm";
import { loadNotices } from "@/lib/twitter-notifications";
import { TwitterError } from "@/lib/twitter-service";
import { Empty, LoadError, PageHeader, shortTime, Skeleton, useLive, useTw } from "./tw-ui";

const LABEL = { like: "赞了你的推文", repost: "转发了你的推文", reply: "回复了你", quote: "引用了你", mention: "提到了你", follow: "关注了你" };

export function NotificationsPage() {
    const { world, viewer, push, back } = useTw();
    const { data, error, retry } = useLive(async () => {
        const notices = await loadNotices(world, viewer.id);
        const people = await db.accounts.bulkGet(notices.map(n => n.fromId));
        return notices.map((n, i) => ({ ...n, name: people[i]?.name ?? "已删除账号" }));
    }, [world.id, viewer.id]);
    useEffect(() => () => { localStorage.setItem(`tw-seen:${viewer.id}`, String(Date.now())); }, [viewer.id]);
    return (
        <>
            <PageHeader onBack={back} title="通知" />
            {error ? <LoadError retry={retry} /> : !data ? <Skeleton /> : data.length ? data.map(n => (
                <button type="button" className="tw-trend" key={n.key} onClick={() => push(n.postId ? { page: "thread", id: n.postId } : { page: "profile", id: n.fromId })}>
                    <b>{n.name} {LABEL[n.kind]}</b>{n.text && <small>{n.text}</small>}<small>{shortTime(n.at)}</small>
                </button>
            )) : <Empty title="还没有通知" text="有人和你互动后会出现在这里。" />}
        </>
    );
}

export function MessagesPage() {
    const { world, accounts, push, back } = useTw();
    const me = accounts.user.id;
    const { data, error, retry } = useLive(async () => {
        const all = (await db.messages.where("worldId").equals(world.id).toArray()).filter(m => m.fromId === me || m.toId === me).sort((a, b) => b.createdAt - a.createdAt);
        const ids = [...new Set([accounts.char.id, ...all.map(m => m.fromId === me ? m.toId : m.fromId)])];
        return (await db.accounts.bulkGet(ids)).flatMap(a => a ? [{ a, last: all.find(m => m.fromId === a.id || m.toId === a.id), unread: all.filter(m => m.fromId === a.id && !m.readAt).length }] : []);
    }, [world.id]);
    return (
        <>
            <PageHeader onBack={back} title="私信" sub={`@${accounts.user.handle}`} />
            {error ? <LoadError retry={retry} /> : !data ? <Skeleton /> : data.map(({ a, last, unread }) => (
                <button type="button" className="tw-trend" key={a.id} onClick={() => push({ page: "chat", id: a.id })}>
                    <b>{a.name}{unread ? `（${unread} 条未读）` : ""}</b><small>{last?.text ?? "还没有聊过"}</small>
                </button>
            ))}
        </>
    );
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
    if (error) return <><PageHeader onBack={back} title="私信" /><LoadError retry={retry} /></>;
    if (!data) return <><PageHeader onBack={back} title="私信" /><Skeleton /></>;
    if (!data.other) return <><PageHeader onBack={back} title="私信" /><Empty title="账号不存在" text="它可能属于另一个世界。" /></>;
    return (
        <>
            <PageHeader onBack={back} title={data.other.name} sub={`@${data.other.handle}`} />
            {data.messages.map(m => (
                <div className="tw-section" key={m.id} style={{ textAlign: m.fromId === me ? "right" : "left", whiteSpace: "pre-wrap" }}>
                    <div>{m.text}</div><small>{shortTime(m.createdAt)}{m.fromId === me && m.readAt ? " · 已读" : ""}</small>
                </div>
            ))}
            <div className="tw-search"><input aria-label="私信内容" placeholder="发私信" value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) void send(); }} /></div>
            <button type="button" className="tw-btn" disabled={!text.trim()} onClick={() => void send()}>发送</button>
            {failed && <p role="alert" className="tw-section">{failed}</p>}
        </>
    );
}
