"use client";

import { useState } from "react";
import { reviewSubmission } from "@/lib/twitter-couple";
import { twitterDb as db } from "@/lib/twitter-db";
import { TwitterError } from "@/lib/twitter-service";
import { buildDaily } from "@/lib/twitter-world";
import { Empty, LoadError, PageHeader, shortTime, Skeleton, useLive, useTw } from "./tw-ui";

export function SubmissionsPage() {
    const { world, back } = useTw();
    const [failed, setFailed] = useState("");
    const { data, error, retry } = useLive(async () => (await db.submissions.where("worldId").equals(world.id).toArray()).sort((a, b) => b.createdAt - a.createdAt), [world.id]);
    const review = (id: string, ok: boolean) => reviewSubmission(id, ok).then(() => setFailed(""), e => setFailed(e instanceof TwitterError ? e.message : "操作失败，请重试"));
    return (
        <>
            <PageHeader onBack={back} title="情侣账号投稿箱" />
            {failed && <p role="alert" className="tw-section">{failed}</p>}
            {error ? <LoadError retry={retry} /> : !data ? <Skeleton /> : data.length ? data.map(s => (
                <div className="tw-section" key={s.id}>
                    <p>{s.text}</p><small>{shortTime(s.createdAt)} · {s.status === "pending" ? "等你审批" : s.status === "approved" ? "已发布" : "已退回"}</small>
                    {s.status === "pending" && <div><button type="button" className="tw-btn" onClick={() => void review(s.id, true)}>发布</button> <button type="button" className="tw-btn is-ghost" onClick={() => void review(s.id, false)}>退回</button></div>}
                </div>
            )) : <Empty title="投稿箱是空的" text="Char 想用情侣账号发东西时，会先放在这里。" />}
        </>
    );
}

export function DailyPage() {
    const { world, push, back: goBack } = useTw();
    const [back, setBack] = useState(0);
    const date = new Date(); date.setHours(0, 0, 0, 0); date.setDate(date.getDate() - back);
    const day = date.getTime();
    const { data, error, retry } = useLive(async () => {
        const [posts, follows, likes, reposts, events, accounts] = await Promise.all([db.posts, db.follows, db.likes, db.reposts, db.events, db.accounts].map(t => t.where("worldId").equals(world.id).toArray()) as [ReturnType<typeof db.posts.toArray>, ReturnType<typeof db.follows.toArray>, ReturnType<typeof db.likes.toArray>, ReturnType<typeof db.reposts.toArray>, ReturnType<typeof db.events.toArray>, ReturnType<typeof db.accounts.toArray>]);
        const report = buildDaily({ day, userId: world.userAccountId, charId: world.charAccountId, posts, follows, reactions: [...likes, ...reposts] });
        const next = new Date(day); next.setDate(next.getDate() + 1);
        return {
            report,
            posts: new Map(posts.map(p => [p.id, p])),
            names: new Map(accounts.map(a => [a.id, a.name])),
            events: events.filter(e => e.startAt < next.getTime() && e.endAt > day),
        };
    }, [world.id, day]);

    if (error) return <><PageHeader onBack={goBack} title="世界日报" /><LoadError retry={retry} /></>;
    const postList = (title: string, ids: string[]) => ids.length > 0 && data && (
        <><h2 className="tw-section">{title}</h2>{ids.map(id => {
            const p = data.posts.get(id);
            return p && <button type="button" className="tw-trend" key={id} onClick={() => push({ page: "thread", id })}><small>{data.names.get(p.authorId)}</small><b>{p.text || "（图片或视频）"}</b></button>;
        })}</>
    );
    const people = (title: string, ids: string[]) => ids.length > 0 && data && <p className="tw-section">{title}：{ids.map(id => data.names.get(id)).join("、")}</p>;
    return (
        <>
            <PageHeader onBack={goBack} title="世界日报" sub={date.toLocaleDateString("zh-CN")} />
            <div className="tw-section">
                <button type="button" className="tw-btn is-ghost" onClick={() => setBack(back + 1)}>前一天</button> <button type="button" className="tw-btn is-ghost" disabled={!back} onClick={() => setBack(back - 1)}>后一天</button>
            </div>
            {!data ? <Skeleton /> : !data.report.total && !data.events.length && !data.report.newFollowers.length && !data.report.charFollows.length ? <Empty title="这一天很安静" text="没有记录到任何动静。" /> : (
                <>
                    <p className="tw-section">当天共 {data.report.total} 条推文</p>
                    {data.events.map(e => <p className="tw-section" key={e.id}>世界事件：{e.title}。{e.summary}</p>)}
                    {postList("Char 的动态", data.report.charPosts)}
                    {people("Char 新关注了", data.report.charFollows)}
                    {people("你的新粉丝", data.report.newFollowers)}
                    {postList("给你的回复", data.report.replies)}
                    {postList("当天热门", data.report.hot)}
                </>
            )}
        </>
    );
}
