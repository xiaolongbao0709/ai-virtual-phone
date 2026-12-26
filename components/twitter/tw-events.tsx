"use client";

import { twitterDb as db } from "@/lib/twitter-db";
import { eventPhase } from "@/lib/twitter-world";
import { Empty, LoadError, PageHeader, shortTime, Skeleton, useLive, useTw } from "./tw-ui";

export function EventsPage() {
    const { world, push, back } = useTw();
    const { data, error, retry } = useLive(async () => {
        const now = Date.now();
        const events = (await db.events.where("worldId").equals(world.id).toArray()).filter(e => e.startAt <= now).sort((a, b) => b.startAt - a.startAt);
        return Promise.all(events.map(async e => {
            const posts = await db.posts.where("tagKeys").equals(e.tag.replace(/^#/, "").toLowerCase())
                .filter(p => p.worldId === world.id && p.createdAt >= e.startAt).toArray();
            return { ...e, phase: eventPhase(e, now), posts: posts.length, people: new Set(posts.map(p => p.authorId)).size };
        }));
    }, [world.id]);
    return (
        <>
            <PageHeader onBack={back} title="事件档案" />
            {error ? <LoadError retry={retry} /> : !data ? <Skeleton /> : data.length ? data.map(e => (
                <button type="button" className="tw-trend" key={e.id} onClick={() => push({ page: "search", q: `#${e.tag.replace(/^#/, "")}` })}>
                    <span><b>{e.title}</b><small>{e.summary}</small><small>{e.phase}，{shortTime(e.startAt)}开始，{e.people} 人发了 {e.posts} 条帖子</small></span>
                </button>
            )) : <Empty title="还没有发生过事件" text="世界运行一段时间后，发生过的事会记录在这里。" />}
        </>
    );
}
