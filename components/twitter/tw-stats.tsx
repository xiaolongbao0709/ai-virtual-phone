"use client";

import { twitterDb as db } from "@/lib/twitter-db";
import { LoadError, PageHeader, Skeleton, useLive, useTw } from "./tw-ui";
import { PostCard } from "./tw-post";
import { buildViews } from "@/lib/twitter-queries";

export function StatsPage() {
    const { viewer, back } = useTw();
    const { data, error, retry } = useLive(async () => {
        const id = viewer.id;
        const since = Date.now() - 7 * 86_400_000;
        const posts = await db.posts.where("[authorId+createdAt]").between([id, 0], [id, Infinity]).toArray();
        const ids = posts.map(p => p.id);
        const [likes, reposts, replies, followers] = await Promise.all([
            db.likes.where("postId").anyOf(ids).filter(r => r.accountId !== id).toArray(),
            db.reposts.where("postId").anyOf(ids).filter(r => r.accountId !== id).toArray(),
            db.posts.where("replyToId").anyOf(ids).filter(p => p.authorId !== id).toArray(),
            db.follows.where("toId").equals(id).toArray(),
        ]);
        const score = new Map<string, number>();
        for (const key of [...likes.map(r => r.postId), ...reposts.map(r => r.postId), ...replies.map(p => p.replyToId!)]) score.set(key, (score.get(key) ?? 0) + 1);
        const best = posts.filter(p => score.has(p.id)).sort((a, b) => score.get(b.id)! - score.get(a.id)!).slice(0, 3);
        const recent = <T extends { createdAt: number }>(rows: T[]) => rows.filter(r => r.createdAt >= since).length;
        const rows: [string, number, number][] = [
            ["帖子", posts.length, recent(posts)], ["粉丝", followers.length, recent(followers)], ["获赞", likes.length, recent(likes)],
            ["被转发", reposts.length, recent(reposts)], ["收到回复", replies.length, recent(replies)],
        ];
        return { rows, best: await buildViews(best, id, new Set<string>()) };
    }, [viewer.id]);
    return (
        <>
            <PageHeader onBack={back} title="账号数据" sub={`@${viewer.handle}`} />
            {error ? <LoadError retry={retry} /> : !data ? <Skeleton /> : (
                <>
                    {data.rows.map(([label, total, week]) => <div className="tw-stat" key={label}><span>{label}</span><b>{total}</b><small>近 7 天 +{week}</small></div>)}
                    <h2 className="tw-section">互动最多的帖子</h2>
                    {data.best.length ? data.best.map(view => <PostCard key={view.post.id} view={view} />) : <p className="tw-hint">还没有人和这个账号的帖子互动。</p>}
                </>
            )}
        </>
    );
}
