"use client";

import { useState } from "react";
import { twitterDb as db } from "@/lib/twitter-db";
import { loadListFeed } from "@/lib/twitter-queries";
import { Avatar, Empty, LoadError, PageHeader, Skeleton, useLive, useTw } from "./tw-ui";
import { PostCard } from "./tw-post";

export function ListsPage() {
    const { world, viewer, push, back, run } = useTw();
    const [name, setName] = useState("");
    const { data, error, retry } = useLive(() => db.lists.where("worldId").equals(world.id).filter(l => l.ownerId === viewer.id).toArray(), [world.id, viewer.id]);
    const create = async () => {
        const title = name.trim();
        if (title && await run(() => db.lists.add({ id: crypto.randomUUID(), worldId: world.id, ownerId: viewer.id, name: title, memberIds: [] }), "列表已创建")) setName("");
    };
    return (
        <>
            <PageHeader onBack={back} title="列表" />
            <div className="tw-list-new"><input value={name} maxLength={25} placeholder="新列表名称" aria-label="新列表名称" onChange={e => setName(e.target.value)} /><button type="button" className="tw-btn" disabled={!name.trim()} onClick={() => void create()}>创建</button></div>
            {error ? <LoadError retry={retry} /> : !data ? <Skeleton /> : data.length ? data.map(l => (
                <button type="button" className="tw-trend" key={l.id} onClick={() => push({ page: "list", id: l.id })}><b>{l.name}</b><small>{l.memberIds.length} 位成员</small></button>
            )) : <Empty title="还没有列表" text="把想单独看的账号放进一个列表。" />}
        </>
    );
}

export function ListPage({ id }: { id: string }) {
    const { world, viewer, back, run } = useTw();
    const [editing, setEditing] = useState(false);
    const [confirming, setConfirming] = useState(false);
    const { data, error, retry } = useLive(async () => {
        const list = await db.lists.get(id);
        if (!list || list.worldId !== world.id || list.ownerId !== viewer.id) return { list: null, people: [], feed: [] };
        const people = await db.accounts.where("worldId").equals(world.id).filter(a => a.id !== viewer.id).toArray();
        return { list, people, feed: await loadListFeed(world.id, viewer.id, list.memberIds) };
    }, [id, world.id, viewer.id]);
    if (error) return <><PageHeader onBack={back} title="列表" /><LoadError retry={retry} /></>;
    if (!data) return <><PageHeader onBack={back} title="列表" /><Skeleton /></>;
    const { list, people, feed } = data;
    if (!list) return <><PageHeader onBack={back} title="列表" /><Empty title="列表不存在" text="它可能已被删除，或属于另一个账号。" /></>;
    const toggle = (who: string) => void run(() => db.lists.update(id, { memberIds: list.memberIds.includes(who) ? list.memberIds.filter(m => m !== who) : [...list.memberIds, who] }));
    return (
        <>
            <PageHeader onBack={back} title={list.name} sub={`${list.memberIds.length} 位成员`} right={<button type="button" className="tw-btn" onClick={() => setEditing(v => !v)}>{editing ? "完成" : "管理成员"}</button>} />
            {editing ? (
                <>
                    {people.map(a => <button type="button" className="tw-switch tw-list-person" role="checkbox" aria-checked={list.memberIds.includes(a.id)} key={a.id} onClick={() => toggle(a.id)}><Avatar account={a} size={38} /><span><b>{a.name}</b><small>@{a.handle}{list.memberIds.includes(a.id) ? " · 已在列表" : ""}</small></span></button>)}
                    <button type="button" className="tw-trend" onClick={() => confirming ? void run(() => db.lists.delete(id), "列表已删除").then(ok => { if (ok) back(); }) : setConfirming(true)}><b>{confirming ? "再点一次确认删除" : "删除列表"}</b></button>
                </>
            ) : feed.length ? feed.map(item => <PostCard key={item.key} view={item.view} />) : <Empty title="还没有内容" text="点“管理成员”添加账号，他们的帖子会出现在这里。" />}
        </>
    );
}
