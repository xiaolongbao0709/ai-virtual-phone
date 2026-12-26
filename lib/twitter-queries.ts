// lib/twitter-queries.ts
// 「Twitter」的只读查询。所有数字都由互动记录实时数出来，不存「假计数」。

import { recommendBoost } from "./twitter-world";
import { twitterDb as db } from "./twitter-db";
import { TREND_WINDOW_MS } from "./twitter-service";
import type { TwAccount, TwAction, TwAgent, TwDraft, TwMemory, TwRelation, TwEdge, TwFeedItem, TwMedia, TwPost, TwPostView, TwReaction, TwTrend, TwWorld } from "./twitter-types";

const MIN = "";
const span = (id: string): [[string, number], [string, number]] => [[id, 0], [id, Infinity]];

export type FeedTab = "following" | "foryou" | "couple";
export type ProfileTab = "posts" | "replies" | "media" | "likes";

export const listWorlds = () => db.worlds.orderBy("createdAt").reverse().toArray();

export async function worldStats(worldId: string) {
    const [accounts, posts, follows, likes, reposts] = await Promise.all(
        [db.accounts, db.posts, db.follows, db.likes, db.reposts].map(t => t.where("worldId").equals(worldId).count()));
    return { accounts, posts, follows, likes, reposts };
}

export async function worldAccounts(world: TwWorld): Promise<{ user: TwAccount; char: TwAccount; couple: TwAccount } | null> {
    const [user, char, couple] = await db.accounts.bulkGet([world.userAccountId, world.charAccountId, world.coupleAccountId]);
    return user && char && couple ? { user, char, couple } : null;
}

export async function accountByHandle(worldId: string, handle: string): Promise<TwAccount | undefined> {
    return db.accounts.where("[worldId+handleKey]").equals([worldId, handle.toLowerCase()]).first();
}

/** hidden = 任一方屏蔽（处处不可见）；quiet = hidden + 静音（只在信息流里隐藏） */
async function visibility(viewerId: string): Promise<{ hidden: Set<string>; quiet: Set<string> }> {
    const [out, inc, muted] = await Promise.all([
        db.blocks.where("fromId").equals(viewerId).toArray(),
        db.blocks.where("toId").equals(viewerId).toArray(),
        db.mutes.where("fromId").equals(viewerId).toArray(),
    ]);
    const hidden = new Set([...out.map(e => e.toId), ...inc.map(e => e.fromId)]);
    return { hidden, quiet: new Set([...hidden, ...muted.map(e => e.toId)]) };
}

function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
    const map = new Map<string, T[]>();
    for (const row of rows) {
        const k = key(row);
        const list = map.get(k);
        if (list) list.push(row); else map.set(k, [row]);
    }
    return map;
}

export async function buildViews(posts: TwPost[], viewerId: string, hidden: Set<string>, withQuotes = true): Promise<TwPostView[]> {
    if (!posts.length) return [];
    const ids = Array.from(new Set(posts.map(p => p.id)));
    const [media, likes, reposts, marks, votes, replies, quotes] = await Promise.all([
        db.media.where("postId").anyOf(ids).toArray(),
        db.likes.where("postId").anyOf(ids).toArray(),
        db.reposts.where("postId").anyOf(ids).toArray(),
        db.bookmarks.bulkGet(ids.map((id): [string, string] => [id, viewerId])),
        db.votes.where("postId").anyOf(ids).toArray(),
        db.posts.where("replyToId").anyOf(ids).toArray(),
        db.posts.where("quoteOfId").anyOf(ids).toArray(),
    ]);
    const parents = await db.posts.bulkGet(posts.map(p => p.replyToId ?? MIN));
    const accountIds = new Set<string>();
    posts.forEach(p => { accountIds.add(p.authorId); if (p.signedBy) accountIds.add(p.signedBy); });
    parents.forEach(p => { if (p) accountIds.add(p.authorId); });
    const accounts = new Map((await db.accounts.bulkGet([...accountIds])).filter((a): a is TwAccount => Boolean(a)).map(a => [a.id, a]));

    const quoted = new Map<string, TwPostView>();
    if (withQuotes) {
        const sources = (await db.posts.bulkGet(posts.map(p => p.quoteOfId ?? MIN)))
            .filter((p): p is TwPost => Boolean(p) && !hidden.has(p!.authorId));
        for (const view of await buildViews(sources, viewerId, hidden, false)) quoted.set(view.post.id, view);
    }
    const by = {
        media: groupBy(media, (r: TwMedia) => r.postId),
        likes: groupBy(likes, (r: TwReaction) => r.postId),
        reposts: groupBy(reposts, (r: TwReaction) => r.postId),
        votes: groupBy(votes, r => r.postId),
        replies: groupBy(replies, r => r.replyToId!),
        quotes: groupBy(quotes, r => r.quoteOfId!),
    };
    const marked = new Set(marks.filter(Boolean).map(m => m!.postId));
    return posts.flatMap((post, i): TwPostView[] => {
        const author = accounts.get(post.authorId);
        if (!author) return [];
        const postVotes = by.votes.get(post.id) ?? [];
        const parent = parents[i];
        return [{
            post, author,
            signer: post.signedBy ? accounts.get(post.signedBy) : undefined,
            media: (by.media.get(post.id) ?? []).sort((a, b) => a.order - b.order),
            likes: by.likes.get(post.id)?.length ?? 0,
            reposts: by.reposts.get(post.id)?.length ?? 0,
            replies: by.replies.get(post.id)?.length ?? 0,
            quotes: by.quotes.get(post.id)?.length ?? 0,
            liked: Boolean(by.likes.get(post.id)?.some(r => r.accountId === viewerId)),
            reposted: Boolean(by.reposts.get(post.id)?.some(r => r.accountId === viewerId)),
            bookmarked: marked.has(post.id),
            pinned: author.pinnedPostId === post.id,
            votes: post.poll?.options.map((_, o) => postVotes.filter(v => v.option === o).length),
            myVote: postVotes.find(v => v.accountId === viewerId)?.option,
            replyTo: post.replyToId ? { postId: post.replyToId, handle: parent ? accounts.get(parent.authorId)?.handle : undefined } : undefined,
            quote: post.quoteOfId ? quoted.get(post.quoteOfId) ?? null : undefined,
        }];
    });
}

const toFeed = (views: TwPostView[]): TwFeedItem[] => views.map(view => ({ key: view.post.id, at: view.post.createdAt, view }));

/** 真实互动 + 时间衰减；没有互动的新推文也有基础分，不会被埋掉 */
export function heatScore(view: Pick<TwPostView, "likes" | "reposts" | "replies" | "quotes" | "post">, now = Date.now()): number {
    const hours = Math.max(0, now - view.post.createdAt) / 3_600_000;
    return (1 + view.likes + view.replies * 2 + (view.reposts + view.quotes) * 3) / Math.pow(hours + 2, 1.5);
}

export async function loadFeed(world: TwWorld, viewerId: string, tab: FeedTab, limit: number): Promise<{ items: TwFeedItem[]; more: boolean }> {
    const { hidden, quiet } = await visibility(viewerId);
    if (tab === "couple") {
        const posts = await db.posts.where("[authorId+createdAt]").between(...span(world.coupleAccountId)).reverse()
            .filter(p => !p.replyToId).limit(limit + 1).toArray();
        return { items: toFeed(await buildViews(posts.slice(0, limit), viewerId, hidden)), more: posts.length > limit };
    }
    if (tab === "foryou") {
        const followed = new Set((await db.follows.where("fromId").equals(viewerId).toArray()).map(f => f.toId));
        const liked = await db.likes.where("[accountId+createdAt]").between(...span(viewerId)).reverse().limit(50).toArray();
        const tastes = new Set((await db.posts.bulkGet(liked.map(l => l.postId))).flatMap(p => p?.tagKeys ?? []));
        const posts = await db.posts.where("[worldId+createdAt]").between(...span(world.id)).reverse()
            .filter(p => !p.replyToId && !quiet.has(p.authorId)).limit(400).toArray();
        const now = Date.now();
        const ranked = (await buildViews(posts, viewerId, hidden))
            .map(view => ({ view, score: heatScore(view, now) * recommendBoost({ followed: followed.has(view.post.authorId), mutual: 0, sharedTags: view.post.tagKeys.filter(k => tastes.has(k)).length }) })).sort((a, b) => b.score - a.score).map(r => r.view);
        return { items: toFeed(ranked.slice(0, limit)), more: ranked.length > limit };
    }
    const following = await db.follows.where("fromId").equals(viewerId).toArray();
    const circle = new Set([viewerId, ...following.map(f => f.toId)]);
    // 情侣账号的时间线天然包含两位主人，不需要（也不伪造）关注关系
    if (viewerId === world.coupleAccountId) { circle.add(world.userAccountId); circle.add(world.charAccountId); }
    const [posts, reposts] = await Promise.all([
        db.posts.where("[worldId+createdAt]").between(...span(world.id)).reverse()
            .filter(p => !p.replyToId && circle.has(p.authorId) && !quiet.has(p.authorId)).limit(limit + 1).toArray(),
        db.reposts.where("[worldId+createdAt]").between(...span(world.id)).reverse()
            .filter(r => circle.has(r.accountId) && !quiet.has(r.accountId)).limit(limit + 1).toArray(),
    ]);
    const merged = await mergeReposts(posts, reposts, viewerId, quiet, hidden);
    return { items: merged.slice(0, limit), more: Math.max(merged.length, posts.length, reposts.length) > limit };
}

async function mergeReposts(posts: TwPost[], reposts: TwReaction[], viewerId: string, skip: Set<string>, hidden: Set<string>): Promise<TwFeedItem[]> {
    const sources = (await db.posts.bulkGet(reposts.map(r => r.postId)));
    const all = new Map<string, TwPost>();
    [...posts, ...sources].forEach(p => { if (p && !skip.has(p.authorId)) all.set(p.id, p); });
    const views = new Map((await buildViews([...all.values()], viewerId, hidden)).map(v => [v.post.id, v]));
    const people = new Map((await db.accounts.bulkGet(reposts.map(r => r.accountId))).filter(Boolean).map(a => [a!.id, a!]));
    const items: TwFeedItem[] = [
        ...posts.flatMap(p => views.has(p.id) ? [{ key: p.id, at: p.createdAt, view: views.get(p.id)! }] : []),
        ...reposts.flatMap(r => views.has(r.postId) ? [{ key: `${r.postId}:${r.accountId}`, at: r.createdAt, view: views.get(r.postId)!, repostedBy: people.get(r.accountId) }] : []),
    ].sort((a, b) => b.at - a.at);
    // 同一条推文只出现一次，保留最近的那次
    const seen = new Set<string>();
    return items.filter(item => !seen.has(item.view.post.id) && Boolean(seen.add(item.view.post.id)));
}

export type ProfileData = {
    account: TwAccount;
    postCount: number;
    followers: number;
    following: number;
    likesReceived: number;
    repostsReceived: number;
    isFollowing: boolean;
    followsViewer: boolean;
    blocking: boolean;
    blockedBy: boolean;
    muted: boolean;
};

export async function loadProfile(accountId: string, viewerId: string): Promise<ProfileData | null> {
    const account = await db.accounts.get(accountId);
    if (!account) return null;
    const postIds = await db.posts.where("[authorId+createdAt]").between(...span(accountId)).primaryKeys();
    const [followers, following, likesReceived, repostsReceived, out, back, blocking, blockedBy, muted] = await Promise.all([
        db.follows.where("toId").equals(accountId).count(),
        db.follows.where("fromId").equals(accountId).count(),
        db.likes.where("postId").anyOf(postIds).count(),
        db.reposts.where("postId").anyOf(postIds).count(),
        db.follows.get([viewerId, accountId]), db.follows.get([accountId, viewerId]),
        db.blocks.get([viewerId, accountId]), db.blocks.get([accountId, viewerId]),
        db.mutes.get([viewerId, accountId]),
    ]);
    return {
        account, postCount: postIds.length, followers, following, likesReceived, repostsReceived,
        isFollowing: Boolean(out), followsViewer: Boolean(back), blocking: Boolean(blocking), blockedBy: Boolean(blockedBy), muted: Boolean(muted),
    };
}

export async function loadProfileFeed(accountId: string, viewerId: string, tab: ProfileTab, limit: number): Promise<{ items: TwFeedItem[]; more: boolean }> {
    const { hidden } = await visibility(viewerId);
    if (hidden.has(accountId)) return { items: [], more: false };
    const own = () => db.posts.where("[authorId+createdAt]").between(...span(accountId)).reverse();
    if (tab === "posts") {
        const [posts, reposts, account] = await Promise.all([
            own().filter(p => !p.replyToId).limit(limit + 1).toArray(),
            db.reposts.where("[accountId+createdAt]").between(...span(accountId)).reverse().limit(limit + 1).toArray(),
            db.accounts.get(accountId),
        ]);
        const merged = await mergeReposts(posts, reposts, viewerId, hidden, hidden);
        const items = merged.filter(item => item.view.post.id !== account?.pinnedPostId).slice(0, limit);
        const pinned = account?.pinnedPostId ? await db.posts.get(account.pinnedPostId) : undefined;
        if (pinned) items.unshift(...toFeed(await buildViews([pinned], viewerId, hidden)));
        return { items, more: Math.max(merged.length, posts.length, reposts.length) > limit };
    }
    let posts: TwPost[];
    let more = false;
    if (tab === "likes") {
        const likes = await db.likes.where("[accountId+createdAt]").between(...span(accountId)).reverse().limit(limit + 1).toArray();
        posts = (await db.posts.bulkGet(likes.map(l => l.postId))).filter((p): p is TwPost => Boolean(p) && !hidden.has(p!.authorId));
        more = likes.length > limit;
    } else {
        posts = await own().filter(p => tab === "replies" ? Boolean(p.replyToId) : p.mediaCount > 0).limit(limit + 1).toArray();
        more = posts.length > limit;
    }
    return { items: toFeed(await buildViews(posts.slice(0, limit), viewerId, hidden)), more };
}

export async function loadAlbum(accountId: string, limit: number): Promise<TwMedia[]> {
    const rows = await db.media.where("[authorId+createdAt]").between(...span(accountId)).reverse().limit(limit).toArray();
    // 新推文在前，同一条推文里保持发布时的顺序
    return rows.sort((a, b) => b.createdAt - a.createdAt || a.order - b.order);
}

export type ThreadData = { ancestors: TwPostView[]; missingParent: boolean; focus: TwPostView; replies: TwPostView[] };

export async function loadThread(postId: string, viewerId: string): Promise<ThreadData | null> {
    const post = await db.posts.get(postId);
    const { hidden, quiet } = await visibility(viewerId);
    if (!post || hidden.has(post.authorId)) return null;
    const chain: TwPost[] = [];
    let missingParent = false;
    for (let cursor = post.replyToId; cursor && chain.length < 50;) {
        const parent: TwPost | undefined = await db.posts.get(cursor);
        if (!parent || hidden.has(parent.authorId)) { missingParent = true; break; }
        chain.unshift(parent);
        cursor = parent.replyToId;
    }
    const replies = (await db.posts.where("replyToId").equals(postId).sortBy("createdAt")).filter(p => !quiet.has(p.authorId));
    const views = await buildViews([...chain, post, ...replies], viewerId, hidden);
    const focus = views.find(v => v.post.id === postId);
    if (!focus) return null;
    return { ancestors: views.slice(0, chain.length), missingParent, focus, replies: views.slice(chain.length + 1) };
}

export async function loadBookmarks(accountId: string, limit: number): Promise<{ items: TwFeedItem[]; more: boolean }> {
    const { hidden } = await visibility(accountId);
    const rows = await db.bookmarks.where("[accountId+createdAt]").between(...span(accountId)).reverse().limit(limit + 1).toArray();
    const posts = (await db.posts.bulkGet(rows.slice(0, limit).map(r => r.postId))).filter((p): p is TwPost => Boolean(p) && !hidden.has(p!.authorId));
    return { items: toFeed(await buildViews(posts, accountId, hidden)), more: rows.length > limit };
}

export async function loadDrafts(accountId: string): Promise<TwDraft[]> {
    return db.drafts.where("[accountId+updatedAt]").between(...span(accountId)).reverse().toArray();
}

export type PeopleKind = "followers" | "following" | "friends" | "likes" | "reposts" | "blocks" | "mutes";
export type PersonRow = { account: TwAccount; isFollowing: boolean; followsViewer: boolean };

async function decorate(accounts: TwAccount[], viewerId: string): Promise<PersonRow[]> {
    const [out, back] = await Promise.all([
        db.follows.bulkGet(accounts.map((a): [string, string] => [viewerId, a.id])),
        db.follows.bulkGet(accounts.map((a): [string, string] => [a.id, viewerId])),
    ]);
    return accounts.map((account, i) => ({ account, isFollowing: Boolean(out[i]), followsViewer: Boolean(back[i]) }));
}

export async function loadPeople(kind: PeopleKind, id: string, viewerId: string): Promise<PersonRow[]> {
    const { hidden } = await visibility(viewerId);
    let ids: string[];
    if (kind === "friends") {
        // 好友 = 互相关注
        const following = (await db.follows.where("fromId").equals(id).toArray()).sort((a, b) => b.createdAt - a.createdAt);
        const fans = new Set((await db.follows.where("toId").equals(id).toArray()).map(r => r.fromId));
        ids = following.map(r => r.toId).filter(x => fans.has(x));
    } else if (kind === "likes" || kind === "reposts") {
        ids = (await db[kind].where("postId").equals(id).toArray()).sort((a, b) => b.createdAt - a.createdAt).map(r => r.accountId);
    } else {
        const rows: TwEdge[] = kind === "followers" ? await db.follows.where("toId").equals(id).toArray()
            : await (kind === "following" ? db.follows : db[kind]).where("fromId").equals(id).toArray();
        ids = rows.sort((a, b) => b.createdAt - a.createdAt).map(r => kind === "followers" ? r.fromId : r.toId);
    }
    const accounts = (await db.accounts.bulkGet(ids)).filter((a): a is TwAccount => Boolean(a) && (kind === "blocks" || !hidden.has(a!.id)));
    return decorate(accounts, viewerId);
}

export async function loadTrends(worldId: string, viewerId: string, limit = 10): Promise<TwTrend[]> {
    const { quiet } = await visibility(viewerId);
    const since = Date.now() - TREND_WINDOW_MS;
    const posts = await db.posts.where("[worldId+createdAt]").between([worldId, since], [worldId, Infinity])
        .filter(p => p.tagKeys.length > 0 && !quiet.has(p.authorId)).toArray();
    const map = new Map<string, { posts: number; people: Set<string> }>();
    for (const post of posts) for (const key of post.tagKeys) {
        const tag = key.slice(worldId.length + 1);
        const entry = map.get(tag) ?? { posts: 0, people: new Set<string>() };
        entry.posts += 1;
        entry.people.add(post.signedBy ?? post.authorId);
        map.set(tag, entry);
    }
    return [...map].map(([tag, e]) => ({ tag, posts: e.posts, people: e.people.size }))
        .sort((a, b) => b.people - a.people || b.posts - a.posts || a.tag.localeCompare(b.tag)).slice(0, limit);
}

export async function suggestAccounts(worldId: string, viewerId: string, limit = 5): Promise<PersonRow[]> {
    const { quiet } = await visibility(viewerId);
    const rows = await decorate(await db.accounts.where("worldId").equals(worldId).filter(a => a.id !== viewerId && !quiet.has(a.id)).toArray(), viewerId);
    // 「你关注的人也关注了 TA」越多越靠前
    const mine = (await db.follows.where("fromId").equals(viewerId).toArray()).map(f => f.toId);
    const mutual = new Map<string, number>();
    for (const f of await db.follows.where("fromId").anyOf(mine).toArray()) mutual.set(f.toId, (mutual.get(f.toId) ?? 0) + 1);
    return rows.filter(r => !r.isFollowing).sort((a, b) => (mutual.get(b.account.id) ?? 0) - (mutual.get(a.account.id) ?? 0)).slice(0, limit);
}

export async function searchWorld(worldId: string, viewerId: string, query: string, limit: number) {
    const { hidden, quiet } = await visibility(viewerId);
    const q = query.trim().toLowerCase();
    if (!q) return { people: [] as PersonRow[], items: [] as TwFeedItem[], more: false };
    const isTag = /^[#＃]/.test(q);
    const bare = q.replace(/^[#＃@]/, "");
    const posts = isTag
        ? (await db.posts.where("tagKeys").equals(`${worldId}#${bare}`).toArray()).filter(p => !quiet.has(p.authorId)).sort((a, b) => b.createdAt - a.createdAt)
        : await db.posts.where("[worldId+createdAt]").between(...span(worldId)).reverse()
            .filter(p => !quiet.has(p.authorId) && p.text.toLowerCase().includes(q)).limit(limit + 1).toArray();
    const people = isTag ? [] : await db.accounts.where("worldId").equals(worldId)
        .filter(a => !hidden.has(a.id) && (a.handleKey.includes(bare) || a.name.toLowerCase().includes(bare))).limit(20).toArray();
    return {
        people: await decorate(people, viewerId),
        items: toFeed(await buildViews(posts.slice(0, limit), viewerId, hidden)),
        more: posts.length > limit,
    };
}

// ── AI 角色 ──

export type AgentRow = { agent: TwAgent; account: TwAccount };
export async function loadAgents(worldId: string): Promise<AgentRow[]> {
    const agents = await db.agents.where("worldId").equals(worldId).filter(a => a.kind === "npc").toArray();
    const accounts = await db.accounts.bulkGet(agents.map(a => a.accountId));
    const rank = { active: 0, dormant: 1, archived: 2 };
    return agents.flatMap((agent, i) => accounts[i] ? [{ agent, account: accounts[i]! }] : [])
        .sort((a, b) => rank[a.agent.status] - rank[b.agent.status] || b.agent.lastActedAt - a.agent.lastActedAt);
}

export type AgentDetail = AgentRow & { relations: { relation: TwRelation; account: TwAccount; reason?: string }[]; memories: TwMemory[]; actions: TwAction[] };
export async function loadAgentDetail(accountId: string): Promise<AgentDetail | null> {
    const [agent, account] = await Promise.all([db.agents.get(accountId), db.accounts.get(accountId)]);
    if (!agent || !account) return null;
    const relations = (await db.relations.where("fromId").equals(accountId).toArray()).sort((a, b) => Math.abs(b.affinity) - Math.abs(a.affinity));
    const people = await db.accounts.bulkGet(relations.map(r => r.toId));
    const history = await Promise.all(relations.map(r => db.relationHistory.where("[fromId+toId]").equals([r.fromId, r.toId]).sortBy("createdAt")));
    return {
        agent, account,
        relations: relations.flatMap((relation, i) => people[i] ? [{ relation, account: people[i]!, reason: history[i].at(-1)?.reason }] : []),
        memories: await db.memories.where("[accountId+createdAt]").between(...span(accountId)).reverse().toArray(),
        actions: await db.actions.where("[accountId+runAt]").between(...span(accountId)).reverse().limit(20).toArray(),
    };
}

export async function loadActionLog(worldId: string, limit = 30): Promise<{ action: TwAction; account?: TwAccount }[]> {
    const rows = await db.actions.where("[worldId+runAt]").between(...span(worldId)).reverse().limit(limit).toArray();
    const accounts = await db.accounts.bulkGet(rows.map(r => r.accountId));
    return rows.map((action, i) => ({ action, account: accounts[i] }));
}

/** 列表时间线：只看成员的原创帖子，沿用屏蔽与静音规则。 */
export async function loadListFeed(worldId: string, viewerId: string, memberIds: string[]) {
    const { hidden, quiet } = await visibility(viewerId);
    const ids = new Set(memberIds.filter(id => !quiet.has(id)));
    const posts = await db.posts.where("[worldId+createdAt]").between([worldId, 0], [worldId, Infinity]).reverse()
        .filter(p => !p.replyToId && ids.has(p.authorId)).limit(100).toArray();
    return toFeed(await buildViews(posts, viewerId, hidden));
}
