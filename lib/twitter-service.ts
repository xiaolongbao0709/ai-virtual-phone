// lib/twitter-service.ts
// 「Twitter」唯一的写入口。界面和以后的 AI 行为都必须走这里：
// 每个函数先核对 principal 能否使用该账号、目标是否同属一个世界，再在事务里落库。

import { twitterDb as db } from "./twitter-db";
import {
    TW_MAX_IMAGES, TW_MAX_VIDEO_BYTES, TW_TEXT_LIMIT,
    type TwAccount, type TwDraft, type TwEdge, type TwMedia, type TwMediaInput,
    type TwPost, type TwPrincipal, type TwReaction, type TwWorld,
} from "./twitter-types";

export class TwitterError extends Error {}
const fail = (message: string): never => { throw new TwitterError(message); };

export const AS_USER: TwPrincipal = { type: "user" };
const HANDLE_RE = /^[A-Za-z0-9_]{3,20}$/;
const DAY = 86_400_000;

export const newTwitterId = (prefix: string) =>
    `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

export function extractTags(text: string): string[] {
    const tags = Array.from(text.matchAll(/[#＃]([\p{L}\p{N}_]{1,50})/gu), m => m[1].toLowerCase());
    return Array.from(new Set(tags));
}

export function validateHandle(handle: string): string | null {
    return HANDLE_RE.test(handle) ? null : "用户名需为 3–20 位字母、数字或下划线";
}

function canUse(principal: TwPrincipal, account: TwAccount, world: TwWorld): boolean {
    if (principal.type === "user") return account.id === world.userAccountId || account.id === world.coupleAccountId;
    if (principal.accountId === world.userAccountId || principal.accountId === world.coupleAccountId) return false;
    return account.id === principal.accountId
        || (account.id === world.coupleAccountId && principal.accountId === world.charAccountId);
}

async function requireActor(principal: TwPrincipal, accountId: string): Promise<{ actor: TwAccount; world: TwWorld }> {
    const actor = await db.accounts.get(accountId) ?? fail("账号不存在");
    const world = await db.worlds.get(actor.worldId) ?? fail("世界不存在");
    if (!canUse(principal, actor, world)) fail("没有权限使用这个账号");
    return { actor, world };
}

async function isBlockedEither(a: string, b: string): Promise<boolean> {
    return Boolean(await db.blocks.get([a, b]) || await db.blocks.get([b, a]));
}

async function requirePost(actor: TwAccount, postId: string): Promise<TwPost> {
    const post = await db.posts.get(postId);
    if (!post || post.worldId !== actor.worldId) return fail("这条推文已不存在");
    if (await isBlockedEither(actor.id, post.authorId)) fail("由于屏蔽关系，无法互动");
    return post;
}

// ── 世界 ──

export type TwProfileInput = { name: string; handle: string; bio?: string; avatarUrl?: string };
export type CreateWorldInput = {
    name: string; characterId: string;
    user: TwProfileInput; char: TwProfileInput; couple: TwProfileInput;
};

function cleanProfile(input: TwProfileInput, label: string): TwProfileInput {
    const name = input.name.trim();
    const handle = input.handle.trim().replace(/^@/, "");
    if (!name || name.length > 50) fail(`${label}：昵称需为 1–50 个字`);
    const error = validateHandle(handle);
    if (error) fail(`${label}：${error}`);
    const bio = (input.bio ?? "").trim();
    if (bio.length > 300) fail(`${label}：简介最多 300 字`);
    return { ...input, name, handle, bio };
}

export async function createWorld(input: CreateWorldInput): Promise<TwWorld> {
    const name = input.name.trim() || fail("请填写世界名称");
    if (!input.characterId) fail("请选择角色");
    const now = Date.now();
    const id = newTwitterId("w");
    const build = (kind: TwAccount["kind"], raw: TwProfileInput, label: string): TwAccount => {
        const p = cleanProfile(raw, label);
        return {
            id: newTwitterId("a"), worldId: id, kind, name: p.name, bio: p.bio ?? "",
            handle: p.handle, handleKey: p.handle.toLowerCase(), avatarUrl: p.avatarUrl || undefined,
            characterId: kind === "char" ? input.characterId : undefined, createdAt: now,
        };
    };
    const user = build("user", input.user, "你的账号");
    const char = build("char", input.char, "Char 账号");
    const couple = build("couple", input.couple, "情侣账号");
    if (new Set([user.handleKey, char.handleKey, couple.handleKey]).size < 3) fail("三个账号的用户名不能重复");
    const world: TwWorld = {
        id, name, characterId: input.characterId, createdAt: now,
        userAccountId: user.id, charAccountId: char.id, coupleAccountId: couple.id,
    };
    const edge = (fromId: string, toId: string): TwEdge => ({ worldId: id, fromId, toId, createdAt: now });
    await db.transaction("rw", db.worlds, db.accounts, db.follows, async () => {
        await db.worlds.add(world);
        await db.accounts.bulkAdd([user, char, couple]);
        await db.follows.bulkAdd([
            edge(user.id, char.id), edge(char.id, user.id),
            edge(user.id, couple.id), edge(char.id, couple.id),
        ]);
    });
    return world;
}

export async function renameWorld(worldId: string, name: string): Promise<void> {
    const next = name.trim() || fail("请填写世界名称");
    if (!await db.worlds.update(worldId, { name: next }) && !await db.worlds.get(worldId)) fail("世界不存在");
}

export async function deleteWorld(worldId: string): Promise<void> {
    await db.transaction("rw", db.tables, async () => {
        for (const table of db.tables) {
            if (table.name === "worlds") await table.delete(worldId);
            else await table.where("worldId").equals(worldId).delete();
        }
    });
}

// ── 账号资料 ──

export async function updateProfile(
    principal: TwPrincipal, accountId: string,
    input: TwProfileInput & { bannerUrl?: string },
): Promise<void> {
    const profile = cleanProfile(input, "资料");
    await db.transaction("rw", db.worlds, db.accounts, async () => {
        const { actor } = await requireActor(principal, accountId);
        const handleKey = (profile.handle).toLowerCase();
        const taken = await db.accounts.where("[worldId+handleKey]").equals([actor.worldId, handleKey]).first();
        if (taken && taken.id !== actor.id) fail(`@${profile.handle} 已被占用`);
        await db.accounts.put({
            ...actor, name: profile.name, handle: profile.handle, handleKey, bio: profile.bio ?? "",
            avatarUrl: input.avatarUrl || undefined, bannerUrl: input.bannerUrl || undefined,
        });
    });
}

// ── 推文 ──

export type CreatePostInput = {
    /** 由调用方预先生成：同一个 id 重复提交只会落库一次 */
    id?: string;
    communityId?: string;
    accountId: string;
    text: string;
    media?: TwMediaInput[];
    poll?: { options: string[]; hours: number };
    replyToId?: string;
    quoteOfId?: string;
    draftId?: string;
    /** 仅 AI 角色可用：行为排队执行时记录计划时间，不能晚于现在，也不能早于目标推文 */
    at?: number;
};

const actedAt = (principal: TwPrincipal, at: number | undefined, notBefore = 0) => {
    const now = Date.now();
    return principal.type === "agent" && at ? Math.min(now, Math.max(at, notBefore + 1000)) : now;
};

function checkMedia(media: TwMediaInput[]): void {
    const videos = media.filter(m => m.kind === "video");
    if (videos.length && media.length > 1) fail("一条推文只能放 1 个视频，且不能与图片混排");
    if (media.length > TW_MAX_IMAGES) fail(`最多 ${TW_MAX_IMAGES} 张图片`);
    if (videos.some(v => v.blob.size > TW_MAX_VIDEO_BYTES)) fail("视频不能超过 50 MB");
}

export async function createPost(principal: TwPrincipal, input: CreatePostInput): Promise<TwPost> {
    const text = input.text.trim();
    const media = input.media ?? [];
    const options = input.poll?.options.map(o => o.trim()).filter(Boolean);
    if (text.length > TW_TEXT_LIMIT) fail(`正文最多 ${TW_TEXT_LIMIT} 字`);
    checkMedia(media);
    if (options) {
        if (media.length) fail("投票不能与图片或视频同时使用");
        if (options.length < 2 || options.length > 4) fail("投票需要 2–4 个选项");
        if (options.some(o => o.length > 25)) fail("每个投票选项最多 25 字");
        if (new Set(options).size !== options.length) fail("投票选项不能重复");
        if (!text) fail("请写下投票的问题");
    }
    if (!text && !media.length && !input.quoteOfId) fail("写点什么再发布吧");

    const tables = [db.worlds, db.accounts, db.posts, db.media, db.blocks, db.drafts, db.members];
    const saved = await db.transaction("rw", tables, async () => {
        const { actor, world } = await requireActor(principal, input.accountId);
        const id = input.id ?? newTwitterId("p");
        const existing = await db.posts.get(id);
        if (existing) return existing.authorId === actor.id ? existing : fail("推文编号冲突");
        const parent = input.replyToId ? await requirePost(actor, input.replyToId) : undefined;
        const quoted = input.quoteOfId ? await requirePost(actor, input.quoteOfId) : undefined;
        if (input.communityId && !await db.members.get([input.communityId, actor.id])) fail("先加入社区才能发帖");
        const now = actedAt(principal, input.at, (parent ?? quoted)?.createdAt);
        const post: TwPost = {
            id, worldId: world.id, authorId: actor.id, text, mediaCount: media.length,
            tagKeys: extractTags(text).map(tag => `${world.id}#${tag}`), createdAt: now,
        };
        if (actor.kind === "couple") post.signedBy = principal.type === "user" ? world.userAccountId : principal.accountId;
        if (parent) { post.replyToId = parent.id; post.rootId = parent.rootId ?? parent.id; }
        if (input.quoteOfId) post.quoteOfId = input.quoteOfId;
        if (input.communityId) post.communityId = input.communityId;
        if (options) post.poll = { options, endsAt: now + Math.min(7 * 24, Math.max(1, input.poll!.hours)) * 3_600_000 };
        await db.posts.add(post);
        await db.media.bulkAdd(media.map((m, order): TwMedia => ({
            ...m, id: `${id}_${order}`, worldId: world.id, postId: id, authorId: actor.id, order, createdAt: now,
        })));
        if (input.draftId) {
            const draft = await db.drafts.get(input.draftId);
            if (draft?.worldId === world.id) await db.drafts.delete(input.draftId);
        }
        return post;
    });
    // 通知 AI 角色：User 有新动静
    if (principal.type === "user") await db.agentState.where("worldId").equals(saved.worldId).modify(s => { s.dirtyAt ??= Date.now(); });
    return saved;
}

/** 只删除这条推文及其互动；别人的回复和引用保留，界面显示「原推已删除」 */
export async function deletePost(principal: TwPrincipal, postId: string): Promise<void> {
    await db.transaction("rw", [db.worlds, db.accounts, db.posts, db.media, db.likes, db.reposts, db.bookmarks, db.votes], async () => {
        const post = await db.posts.get(postId);
        if (!post) return;
        const { actor } = await requireActor(principal, post.authorId);
        await db.posts.delete(postId);
        for (const table of [db.media, db.likes, db.reposts, db.bookmarks, db.votes]) {
            await table.where("postId").equals(postId).delete();
        }
        if (actor.pinnedPostId === postId) await db.accounts.update(actor.id, { pinnedPostId: undefined });
    });
}

export async function setPinned(principal: TwPrincipal, postId: string, on: boolean): Promise<void> {
    await db.transaction("rw", db.worlds, db.accounts, db.posts, async () => {
        const post = await db.posts.get(postId) ?? fail("这条推文已不存在");
        const { actor } = await requireActor(principal, post.authorId);
        if (post.replyToId) fail("回复不能置顶");
        if (on) await db.accounts.update(actor.id, { pinnedPostId: postId });
        else if (actor.pinnedPostId === postId) await db.accounts.update(actor.id, { pinnedPostId: undefined });
    });
}

// ── 互动：传入目标状态而不是「切换」，重复执行结果不变 ──

async function setReaction(
    table: "likes" | "reposts" | "bookmarks",
    principal: TwPrincipal, accountId: string, postId: string, on: boolean, at?: number,
): Promise<void> {
    await db.transaction("rw", db.worlds, db.accounts, db.posts, db.blocks, db[table], async () => {
        const { actor } = await requireActor(principal, accountId);
        if (!on) { await db[table].delete([postId, actor.id]); return; }
        const post = await requirePost(actor, postId);
        if (await db[table].get([postId, actor.id])) return;
        const row: TwReaction = { worldId: post.worldId, postId, accountId: actor.id, createdAt: actedAt(principal, at, post.createdAt) };
        await db[table].add(row);
    });
}
export const setLike = (p: TwPrincipal, accountId: string, postId: string, on: boolean, at?: number) => setReaction("likes", p, accountId, postId, on, at);
export const setRepost = (p: TwPrincipal, accountId: string, postId: string, on: boolean, at?: number) => setReaction("reposts", p, accountId, postId, on, at);
export const setBookmark = (p: TwPrincipal, accountId: string, postId: string, on: boolean) => setReaction("bookmarks", p, accountId, postId, on);

export async function votePoll(principal: TwPrincipal, accountId: string, postId: string, option: number): Promise<void> {
    await db.transaction("rw", db.worlds, db.accounts, db.posts, db.blocks, db.votes, async () => {
        const { actor } = await requireActor(principal, accountId);
        const post = await requirePost(actor, postId);
        const poll = post.poll ?? fail("这条推文没有投票");
        if (Date.now() >= poll.endsAt) fail("投票已结束");
        if (!Number.isInteger(option) || option < 0 || option >= poll.options.length) fail("选项不存在");
        if (await db.votes.get([postId, actor.id])) fail("这个账号已经投过票了");
        await db.votes.add({ worldId: post.worldId, postId, accountId: actor.id, option, createdAt: Date.now() });
    });
}

// ── 关系 ──

async function requireTarget(actor: TwAccount, targetId: string): Promise<TwAccount> {
    if (actor.id === targetId) fail("不能对自己进行这个操作");
    const target = await db.accounts.get(targetId);
    return target && target.worldId === actor.worldId ? target : fail("账号不存在");
}

export async function setFollow(principal: TwPrincipal, fromId: string, toId: string, on: boolean): Promise<void> {
    await db.transaction("rw", db.worlds, db.accounts, db.blocks, db.follows, async () => {
        const { actor } = await requireActor(principal, fromId);
        const target = await requireTarget(actor, toId);
        if (!on) { await db.follows.delete([actor.id, target.id]); return; }
        if (await isBlockedEither(actor.id, target.id)) fail("由于屏蔽关系，无法关注");
        if (await db.follows.get([actor.id, target.id])) return;
        await db.follows.add({ worldId: actor.worldId, fromId: actor.id, toId: target.id, createdAt: Date.now() });
    });
}

export async function setBlock(principal: TwPrincipal, fromId: string, toId: string, on: boolean): Promise<void> {
    await db.transaction("rw", db.worlds, db.accounts, db.blocks, db.follows, async () => {
        const { actor } = await requireActor(principal, fromId);
        const target = await requireTarget(actor, toId);
        if (!on) { await db.blocks.delete([actor.id, target.id]); return; }
        if (actor.kind === "couple" || target.kind === "couple") fail("情侣共同账号不能参与屏蔽");
        await db.blocks.put({ worldId: actor.worldId, fromId: actor.id, toId: target.id, createdAt: Date.now() });
        await db.follows.bulkDelete([[actor.id, target.id], [target.id, actor.id]]);
    });
}

export async function setMute(principal: TwPrincipal, fromId: string, toId: string, on: boolean): Promise<void> {
    await db.transaction("rw", db.worlds, db.accounts, db.mutes, async () => {
        const { actor } = await requireActor(principal, fromId);
        const target = await requireTarget(actor, toId);
        if (on) await db.mutes.put({ worldId: actor.worldId, fromId: actor.id, toId: target.id, createdAt: Date.now() });
        else await db.mutes.delete([actor.id, target.id]);
    });
}

// ── 草稿 ──

export async function saveDraft(
    principal: TwPrincipal,
    input: Omit<TwDraft, "id" | "worldId" | "updatedAt"> & { id?: string },
): Promise<string> {
    checkMedia(input.media);
    return db.transaction("rw", db.worlds, db.accounts, db.drafts, async () => {
        const { actor } = await requireActor(principal, input.accountId);
        const id = input.id ?? newTwitterId("d");
        await db.drafts.put({ ...input, id, worldId: actor.worldId, updatedAt: Date.now() });
        return id;
    });
}

export async function deleteDraft(principal: TwPrincipal, id: string): Promise<void> {
    await db.transaction("rw", db.worlds, db.accounts, db.drafts, async () => {
        const draft = await db.drafts.get(id);
        if (!draft) return;
        await requireActor(principal, draft.accountId);
        await db.drafts.delete(id);
    });
}

export const TREND_WINDOW_MS = 7 * DAY;

// ── 社区 ──

export async function createCommunity(principal: TwPrincipal, accountId: string, input: { name: string; about: string; rules: string }): Promise<string> {
    const name = input.name.trim().slice(0, 20) || fail("请填写社区名称");
    return db.transaction("rw", db.worlds, db.accounts, db.communities, db.members, async () => {
        const { actor, world } = await requireActor(principal, accountId);
        const same = await db.communities.where("worldId").equals(world.id).filter(c => c.name.toLowerCase() === name.toLowerCase()).count();
        if (same) fail("已经有同名社区");
        const id = newTwitterId("c"), now = Date.now();
        await db.communities.add({ id, worldId: world.id, name, about: input.about.trim().slice(0, 200), rules: input.rules.trim().slice(0, 500), creatorId: actor.id, createdAt: now });
        await db.members.add({ worldId: world.id, communityId: id, accountId: actor.id, joinedAt: now });
        return id;
    });
}

export async function setMembership(principal: TwPrincipal, accountId: string, communityId: string, on: boolean): Promise<void> {
    await db.transaction("rw", db.worlds, db.accounts, db.communities, db.members, async () => {
        const { actor } = await requireActor(principal, accountId);
        if ((await db.communities.get(communityId))?.worldId !== actor.worldId) fail("社区不存在");
        if (!on) await db.members.delete([communityId, actor.id]);
        else if (!await db.members.get([communityId, actor.id])) await db.members.add({ worldId: actor.worldId, communityId, accountId: actor.id, joinedAt: Date.now() });
    });
}
