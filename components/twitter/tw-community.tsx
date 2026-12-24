"use client";

import type { TwCommunity } from "@/lib/twitter-types";
import { useState } from "react";
import { twitterDb as db } from "@/lib/twitter-db";
import { buildViews } from "@/lib/twitter-queries";
import { createCommunity, createPost, setMembership, TwitterError } from "@/lib/twitter-service";
import { Feed } from "./tw-post";
import { Empty, LoadError, PageHeader, Skeleton, useLive, useTw } from "./tw-ui";

const message = (e: unknown) => e instanceof TwitterError ? e.message : "操作失败，请重试";
const who = { type: "user" } as const;

export function CommunityPage({ id }: { id?: string }) {
    return id ? <Detail id={id} /> : <Directory />;
}

function Directory() {
    const { world, viewer, push, back } = useTw();
    const [form, setForm] = useState({ name: "", about: "", rules: "" });
    const [error, setError] = useState("");
    const list = useLive(async () => {
        const rows = await db.communities.where("worldId").equals(world.id).toArray();
        return Promise.all(rows.map(async c => ({ ...c, size: await db.members.where("communityId").equals(c.id).count() })));
    }, [world.id]);
    const create = () => createCommunity(who, viewer.id, form).then(id => { setForm({ name: "", about: "", rules: "" }); setError(""); push({ page: "community", id }); }, e => setError(message(e)));
    return (
        <>
            <PageHeader onBack={back} title="社区" />
            {list.error ? <LoadError retry={list.retry} /> : !list.data ? <Skeleton /> : list.data.length ? list.data.map(c => (
                <button type="button" className="tw-trend" key={c.id} onClick={() => push({ page: "community", id: c.id })}><b>{c.name}</b><small>{c.about}</small><small>{c.size} 位成员</small></button>
            )) : <Empty title="还没有社区" text="在下面建第一个，角色们刷到后可能会加入。" />}
            <h2 className="tw-section">创建社区</h2>
            {([["name", "名称"], ["about", "简介"], ["rules", "社区规则"]] as const).map(([key, label]) => (
                <div className="tw-search" key={key}><input aria-label={label} placeholder={label} value={form[key]} onChange={e => setForm({ ...form, [key]: e.target.value })} /></div>
            ))}
            {error && <p role="alert" className="tw-section">{error}</p>}
            <button type="button" className="tw-btn" disabled={!form.name.trim()} onClick={create}>创建</button>
        </>
    );
}

function Activity({ community, joined }: { community: TwCommunity; joined: boolean }) {
    const { run } = useTw();
    const [title, setTitle] = useState("");
    const now = Date.now();
    const current = community.activity && community.activity.endsAt > now ? community.activity : null;
    if (current) return <p className="tw-hint">进行中的活动：<b>{current.title}</b>，还剩约 {Math.ceil((current.endsAt - now) / 3_600_000)} 小时</p>;
    if (!joined) return null;
    const start = () => void run(() => db.communities.update(community.id, { activity: { title: title.trim(), endsAt: Date.now() + 48 * 3_600_000 } }), "活动已发起");
    return <div className="tw-list-new"><input aria-label="活动主题" maxLength={40} placeholder="发起 48 小时活动，写个主题" value={title} onChange={e => setTitle(e.target.value)} /><button type="button" className="tw-btn" disabled={!title.trim()} onClick={start}>发起</button></div>;
}

function Detail({ id }: { id: string }) {
    const { world, viewer, push, back } = useTw();
    const [text, setText] = useState("");
    const [error, setError] = useState("");
    const info = useLive(async () => {
        const community = await db.communities.get(id);
        const rows = await db.members.where("communityId").equals(id).toArray();
        const members = (await db.accounts.bulkGet(rows.map(r => r.accountId))).flatMap(a => a ? [a] : []);
        return { community: community?.worldId === world.id ? community : null, members, joined: rows.some(r => r.accountId === viewer.id) };
    }, [id, viewer.id]);
    const load = async (limit: number) => {
        const blocks = [...await db.blocks.where("fromId").equals(viewer.id).toArray(), ...await db.blocks.where("toId").equals(viewer.id).toArray()];
        const hidden = new Set(blocks.map(b => b.fromId === viewer.id ? b.toId : b.fromId));
        const posts = (await db.posts.where("communityId").equals(id).toArray()).filter(p => !hidden.has(p.authorId)).sort((a, b) => b.createdAt - a.createdAt);
        const views = await buildViews(posts.slice(0, limit), viewer.id, hidden);
        return { items: views.map(view => ({ key: view.post.id, at: view.post.createdAt, view })), more: posts.length > limit };
    };
    if (info.error) return <><PageHeader onBack={back} title="社区" /><LoadError retry={info.retry} /></>;
    if (!info.data) return <><PageHeader onBack={back} title="社区" /><Skeleton /></>;
    const { community, members, joined } = info.data;
    if (!community) return <><PageHeader onBack={back} title="社区" /><Empty title="社区不存在" text="它可能属于另一个世界。" /></>;
    const fail = (e: unknown) => setError(message(e));
    return (
        <>
            <PageHeader onBack={back} title={community.name} />
            <p className="tw-section">{community.about}</p>
            {community.rules && <p className="tw-section">规则：{community.rules}</p>}
            <Activity community={community} joined={Boolean(joined)} />
            <button type="button" className="tw-btn" onClick={() => void setMembership(who, viewer.id, id, !joined).then(() => setError(""), fail)}>{joined ? "退出社区" : "加入社区"}</button>
            <details className="tw-section"><summary>{members.length} 位成员</summary>
                {members.map(a => <button type="button" className="tw-trend" key={a.id} onClick={() => push({ page: "profile", id: a.id })}><b>{a.name}</b><small>@{a.handle}</small></button>)}
            </details>
            {joined && <>
                <div className="tw-search"><input aria-label="社区帖子" placeholder="说点什么" maxLength={280} value={text} onChange={e => setText(e.target.value)} /></div>
                <button type="button" className="tw-btn" disabled={!text.trim()} onClick={() => void createPost(who, { accountId: viewer.id, communityId: id, text }).then(() => { setText(""); setError(""); }, fail)}>发到社区</button>
            </>}
            {error && <p role="alert" className="tw-section">{error}</p>}
            <Feed key={viewer.id} load={load} deps={[id, viewer.id]} empty={<Empty title="还没有帖子" text="加入后发第一条吧。" />} />
        </>
    );
}
