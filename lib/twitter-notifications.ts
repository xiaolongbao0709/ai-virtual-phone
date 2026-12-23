// lib/twitter-notifications.ts
// 通知不单独存表：直接从真实的点赞、转发、回复、引用、提及、关注记录里算出来。
import { twitterDb as db } from "./twitter-db";
import type { TwWorld } from "./twitter-types";

export type TwNotice = { key: string; kind: "like" | "repost" | "reply" | "quote" | "mention" | "follow"; fromId: string; at: number; postId?: string; text?: string };

export async function loadNotices(world: TwWorld, viewerId: string): Promise<TwNotice[]> {
    const me = await db.accounts.get(viewerId);
    if (!me || me.worldId !== world.id) return [];
    const mine = (await db.posts.where("[authorId+createdAt]").between([viewerId, 0], [viewerId, Infinity]).toArray()).map(p => p.id);
    const out: TwNotice[] = [];
    for (const [kind, table] of [["like", db.likes], ["repost", db.reposts]] as const)
        for (const r of await table.where("postId").anyOf(mine).toArray()) out.push({ key: `${kind}:${r.postId}:${r.accountId}`, kind, fromId: r.accountId, at: r.createdAt, postId: r.postId });
    const own = new Set(mine), at = new RegExp(`@${me.handle}(?![A-Za-z0-9_])`, "i");
    for (const p of await db.posts.where("[worldId+createdAt]").between([world.id, 0], [world.id, Infinity]).reverse().limit(1000).toArray()) {
        const kind = p.replyToId && own.has(p.replyToId) ? "reply" : p.quoteOfId && own.has(p.quoteOfId) ? "quote" : at.test(p.text) ? "mention" : null;
        if (kind) out.push({ key: p.id, kind, fromId: p.authorId, at: p.createdAt, postId: p.id, text: p.text });
    }
    for (const f of await db.follows.where("toId").equals(viewerId).toArray()) out.push({ key: `follow:${f.fromId}`, kind: "follow", fromId: f.fromId, at: f.createdAt });
    const hidden = new Set([...await db.blocks.where("fromId").equals(viewerId).toArray(), ...await db.mutes.where("fromId").equals(viewerId).toArray()].map(e => e.toId));
    for (const b of await db.blocks.where("toId").equals(viewerId).toArray()) hidden.add(b.fromId);
    return out.filter(n => n.fromId !== viewerId && !hidden.has(n.fromId)).sort((a, b) => b.at - a.at).slice(0, 100);
}
