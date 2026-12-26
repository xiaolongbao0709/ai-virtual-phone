// lib/twitter-agent-engine.ts
// 「Twitter」AI 角色引擎：选人 → 组织上下文 → 调用模型 → 校验 → 排队 → 执行 → 记忆与关系。
// 模型只能提出建议；真正的写入全部经过 twitter-service 的权限与规则。
// 与 Float 的连接（API、角色卡、定时器）在 twitter-agent-service.ts，这里可以脱离浏览器测试。

import { twitterDb as db } from "./twitter-db";
import { buildViews, heatScore, loadTrends } from "./twitter-queries";
import { createPost, newTwitterId, setFollow, setLike, setMembership, setRepost, TwitterError, updateProfile, votePoll } from "./twitter-service";
import {
    buildBirthMessages, buildTurnMessages, parseDecisions, parseJsonObject, parsePeople,
    type CharSource, type LlmMessage, type Participant, type PoolPost, type RawAction,
} from "./twitter-agent-prompt";
import {
    TW_DEFAULT_DAILY_CALLS, TW_DEFAULT_NPC_TARGET, TW_SHORT_LIMIT,
    type TwAccount, type TwAction, type TwActionType, type TwAgent, type TwAgentState, type TwPost, type TwPrincipal, type TwWorld,
} from "./twitter-types";
import { activeEvents, canStartEvent, catchUpTimes, eventPrompt, parseEvent, pendingDm } from "./twitter-world";
import { markRead, sendDm, sendProactiveDm, thread } from "./twitter-dm";

export type EngineDeps = {
    /** 返回模型原文；失败抛错 */
    llm: (messages: LlmMessage[], label: string, maxTokens: number) => Promise<string>;
    char: (world: TwWorld) => CharSource | null;
    now?: () => number;
};

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const MAX_ACTIVE_NPCS = 12;
const MEMORY_CAP = 150;
const DAILY_TEXTS = { char: 14, npc: 7 };
/** 额度的这一部分留给回应 User，不被日常活动用光 */
const REACTION_RESERVE = 0.3;
const TEXT_TYPES = new Set<TwActionType>(["post", "reply", "quote"]);
const TYPES = new Set<string>(["post", "reply", "quote", "like", "repost", "follow", "unfollow", "vote", "status", "join", "dm"]);

export const dayKey = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const asAgent = (accountId: string): TwPrincipal => ({ type: "agent", accountId });
const between = (id: string, from = 0): [[string, number], [string, number]] => [[id, from], [id, Infinity]];

// ── 状态与额度 ──

export async function ensureState(worldId: string): Promise<TwAgentState> {
    return db.transaction("rw", db.agentState, async () => {
        const found = await db.agentState.get(worldId);
        if (found) return found;
        const state: TwAgentState = { worldId, enabled: true, dailyCalls: TW_DEFAULT_DAILY_CALLS, npcTarget: TW_DEFAULT_NPC_TARGET, turnCount: 0, lastTurnAt: 0, lastBirthAt: 0, failStreak: 0 };
        await db.agentState.add(state);
        return state;
    });
}

export async function updateAgentSettings(worldId: string, patch: Partial<Pick<TwAgentState, "enabled" | "dailyCalls" | "npcTarget">>): Promise<void> {
    await ensureState(worldId);
    const clean = { ...patch };
    if (clean.dailyCalls !== undefined) clean.dailyCalls = Math.min(200, Math.max(0, Math.round(clean.dailyCalls)));
    if (clean.npcTarget !== undefined) clean.npcTarget = Math.min(30, Math.max(0, Math.round(clean.npcTarget)));
    await db.agentState.update(worldId, { ...clean, failStreak: 0 });
}

export async function usageToday(worldId: string, now = Date.now()): Promise<number> {
    return (await db.usage.get([worldId, dayKey(now)]))?.calls ?? 0;
}

/** 先占额度再请求：中途关闭页面也不会超支 */
async function reserveCall(state: TwAgentState, now: number): Promise<boolean> {
    return db.transaction("rw", db.usage, async () => {
        const row = await db.usage.get([state.worldId, dayKey(now)]) ?? { worldId: state.worldId, day: dayKey(now), calls: 0, failures: 0 };
        if (row.calls >= state.dailyCalls) return false;
        await db.usage.put({ ...row, calls: row.calls + 1 });
        return true;
    });
}

async function settle(worldId: string, now: number, error?: string): Promise<void> {
    await db.transaction("rw", db.usage, db.agentState, async () => {
        const state = await db.agentState.get(worldId);
        if (!state) return;
        await db.agentState.update(worldId, { lastTurnAt: now, failStreak: error ? state.failStreak + 1 : 0, lastError: error });
        if (error) await db.usage.where("[worldId+day]").equals([worldId, dayKey(now)]).modify(u => { u.failures += 1; });
    });
}

// ── NPC 诞生与生命周期 ──

export function npcAvatar(seed: string): string {
    let h = 0;
    for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const hue = h % 360, a = (h >> 3) % 180, x = 20 + (h >> 5) % 60, y = 20 + (h >> 7) % 60, r = 18 + (h >> 9) % 26;
    const shape = h % 3 === 0 ? `<circle cx="${x}" cy="${y}" r="${r}"/>` : h % 3 === 1 ? `<rect x="${x - r}" y="${y - r}" width="${r * 2}" height="${r * 2}" transform="rotate(${a} ${x} ${y})"/>` : `<path d="M-10 ${y}Q50 ${y - r * 2} 110 ${y}V110H-10Z"/>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="hsl(${hue} 22% 38%)"/><g fill="hsl(${(hue + 40) % 360} 30% 68%)">${shape}</g></svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export async function birthNpcs(world: TwWorld, count: number, deps: EngineDeps): Promise<TwAccount[]> {
    const now = deps.now?.() ?? Date.now();
    const accounts = await db.accounts.where("worldId").equals(world.id).toArray();
    const agents = new Map((await db.agents.where("worldId").equals(world.id).toArray()).map(a => [a.accountId, a]));
    const main = accounts.filter(a => a.kind !== "npc");
    const char = accounts.find(a => a.id === world.charAccountId)!;
    const text = await deps.llm(buildBirthMessages({
        count, worldName: world.name, char: deps.char(world) ?? { persona: "" }, charName: char.name,
        people: accounts.filter(a => a.kind === "npc" && agents.has(a.id)).map(a => ({ handle: a.handle, name: a.name, job: agents.get(a.id)?.job })),
        reserved: main.map(a => a.handle), tags: (await loadTrends(world.id, world.userAccountId, 6)).map(t => t.tag),
    }), "Twitter 新用户", 8000);
    const people = parsePeople(text)?.slice(0, count);
    if (!people?.length) throw new TwitterError("模型没有按格式返回新用户");

    return db.transaction("rw", db.accounts, db.agents, db.follows, db.relations, async () => {
        const byHandle = new Map((await db.accounts.where("worldId").equals(world.id).toArray()).map(a => [a.handleKey, a]));
        const names = new Set([...byHandle.values()].map(a => a.name));
        const created: { account: TwAccount; raw: (typeof people)[number]; key: string }[] = [];
        for (const raw of people) {
            if (names.has(raw.name)) continue;
            const base = raw.handle.length >= 3 ? raw.handle : `${raw.handle}user`;
            let handle = base;
            for (let n = 2; byHandle.has(handle.toLowerCase()); n++) handle = `${base.slice(0, 17)}_${n}`;
            const account: TwAccount = {
                id: newTwitterId("a"), worldId: world.id, kind: "npc", handle, handleKey: handle.toLowerCase(),
                name: raw.name, bio: raw.bio, avatarUrl: npcAvatar(handle + raw.name), createdAt: now,
            };
            names.add(raw.name);
            byHandle.set(account.handleKey, account);
            created.push({ account, raw, key: raw.handle.toLowerCase() });
        }
        const lookup = (h: string) => created.find(c => c.key === h)?.account ?? byHandle.get(h);
        await db.accounts.bulkAdd(created.map(c => c.account));
        await db.agents.bulkAdd(created.map(({ account, raw }): TwAgent => ({
            accountId: account.id, worldId: world.id, kind: "npc", status: "active", age: raw.age, job: raw.job, persona: raw.persona,
            background: raw.background, interests: raw.interests, voice: raw.voice, habits: raw.habits, boundary: raw.boundary,
            activity: raw.activity, lastActedAt: 0, createdAt: now,
        })));
        for (const { account, raw } of created) {
            for (const k of raw.knows) {
                const other = lookup(k.handle);
                // 不允许凭空与 User / Char 有旧交
                if (!other || other.id === account.id || other.kind !== "npc") continue;
                await db.relations.put({ worldId: world.id, fromId: account.id, toId: other.id, affinity: k.affinity, label: k.label, updatedAt: now });
                if (k.affinity > 0) await db.follows.put({ worldId: world.id, fromId: account.id, toId: other.id, createdAt: now });
            }
            for (const h of raw.follows) {
                const other = lookup(h);
                if (other && other.id !== account.id) await db.follows.put({ worldId: world.id, fromId: account.id, toId: other.id, createdAt: now });
            }
        }
        return created.map(c => c.account);
    });
}

/** 活跃人数过多时让最久没动静的人休眠；休眠满 30 天归档。身份和历史始终保留 */
export async function runLifecycle(worldId: string, now = Date.now()): Promise<void> {
    await db.transaction("rw", db.agents, async () => {
        const npcs = (await db.agents.where("worldId").equals(worldId).toArray()).filter(a => a.kind === "npc");
        const last = (a: TwAgent) => Math.max(a.lastActedAt, a.createdAt);
        const active = npcs.filter(a => a.status === "active").sort((a, b) => last(b) - last(a));
        for (const a of active.slice(MAX_ACTIVE_NPCS)) await db.agents.update(a.accountId, { status: "dormant" });
        for (const a of npcs) if (a.status === "dormant" && now - last(a) > 30 * DAY) await db.agents.update(a.accountId, { status: "archived" });
    });
}

export async function setAgentStatus(accountId: string, status: TwAgent["status"]): Promise<void> {
    const agent = await db.agents.get(accountId);
    if (!agent || agent.kind !== "npc") throw new TwitterError("只能管理 NPC");
    // 刷新时间，避免唤醒后立刻又被判定为长期不活跃
    await db.agents.update(accountId, { status, ...(status === "active" ? { lastActedAt: Date.now() } : {}) });
}

export async function deleteMemory(id: string): Promise<void> { await db.memories.delete(id); }

// ── 选人 ──

async function ensureCharAgent(world: TwWorld, now: number): Promise<TwAgent> {
    const found = await db.agents.get(world.charAccountId);
    if (found) return found;
    const agent: TwAgent = { accountId: world.charAccountId, worldId: world.id, kind: "char", status: "active", activity: 3, lastActedAt: 0, createdAt: now };
    await db.agents.put(agent);
    // 两人本来就是情侣，好感不从零开始；之后随相处变化
    if (!await db.relations.get([world.charAccountId, world.userAccountId])) {
        await db.relations.put({ worldId: world.id, fromId: world.charAccountId, toId: world.userAccountId, affinity: 70, label: "恋人", updatedAt: now });
    }
    return agent;
}

/** 新推文直接点到的人：被回复、被引用、被 @ */
async function addressedBy(world: TwWorld, posts: TwPost[]): Promise<Set<string>> {
    const ids = new Set<string>();
    for (const post of posts) {
        for (const ref of [post.replyToId, post.quoteOfId]) if (ref) { const target = await db.posts.get(ref); if (target) ids.add(target.authorId); }
        for (const m of post.text.matchAll(/@([A-Za-z0-9_]{3,20})/g)) {
            const account = await db.accounts.where("[worldId+handleKey]").equals([world.id, m[1].toLowerCase()]).first();
            if (account) ids.add(account.id);
        }
    }
    return ids;
}

function weightedPick(pool: TwAgent[], count: number, now: number): TwAgent[] {
    const rest = [...pool], picked: TwAgent[] = [];
    while (rest.length && picked.length < count) {
        const weights = rest.map(a => (a.status === "dormant" ? 0.15 : 1) * a.activity * Math.min(24, 1 + (now - a.lastActedAt) / HOUR));
        let roll = Math.random() * weights.reduce((x, y) => x + y, 0);
        const index = Math.max(0, weights.findIndex(w => (roll -= w) <= 0));
        picked.push(...rest.splice(index, 1));
    }
    return picked;
}

// ── 上下文 ──

async function buildParticipant(agent: TwAgent): Promise<Participant | null> {
    const id = agent.accountId;
    const account = await db.accounts.get(id);
    if (!account) return null;
    const [posts, memories, relations, follows] = await Promise.all([
        db.posts.where("[authorId+createdAt]").between(...between(id)).reverse().limit(8).toArray(),
        db.memories.where("[accountId+createdAt]").between(...between(id)).toArray(),
        db.relations.where("fromId").equals(id).toArray(),
        db.follows.where("fromId").equals(id).toArray(),
    ]);
    // 近期 6 条 + 最重要的 6 条
    const recent = memories.slice(-6);
    const important = memories.slice(0, -6).sort((a, b) => b.importance - a.importance || b.createdAt - a.createdAt).slice(0, 6);
    relations.sort((a, b) => b.updatedAt - a.updatedAt);
    const [people, followed] = await Promise.all([db.accounts.bulkGet(relations.map(r => r.toId)), db.accounts.bulkGet(follows.map(f => f.toId))]);
    return {
        account, agent, recentPosts: posts.map(p => p.text).filter(Boolean),
        memories: [...important, ...recent].sort((a, b) => a.createdAt - b.createdAt),
        relations: relations.flatMap((relation, i) => people[i] ? [{ relation, account: people[i]! }] : []),
        following: followed.flatMap(a => a ? [a.handle] : []),
    };
}

async function buildPool(world: TwWorld, agents: TwAgent[], fresh: TwPost[], now: number): Promise<PoolPost[]> {
    const ids = agents.map(a => a.accountId);
    const blocks = [...await db.blocks.where("fromId").anyOf(ids).toArray(), ...await db.blocks.where("toId").anyOf(ids).toArray()];
    // 只要其中一位看不到，就不放进这一批，避免借别人的眼睛泄露
    const hidden = new Set(blocks.flatMap(b => [b.fromId, b.toId]).filter(id => !ids.includes(id)));
    const recent = await db.posts.where("[worldId+createdAt]").between(...between(world.id, now - 3 * DAY)).reverse().limit(200).toArray();
    const visible = recent.filter(p => !hidden.has(p.authorId));
    const mine = new Set(ids);
    const byId = new Map(visible.map(p => [p.id, p]));
    const answered = new Set(visible.filter(p => mine.has(p.authorId) && p.replyToId).map(p => p.replyToId!));
    const waiting = visible.filter(p => !mine.has(p.authorId) && !answered.has(p.id) && p.replyToId && mine.has(byId.get(p.replyToId)?.authorId ?? ""));
    const freshIds = new Set(fresh.map(p => p.id));
    const chosen = new Map<string, TwPost>();
    const add = (p?: TwPost) => { if (p && !hidden.has(p.authorId)) chosen.set(p.id, p); };
    for (const p of [...fresh.slice(0, 5), ...waiting.slice(0, 6)]) { add(p.replyToId ? byId.get(p.replyToId) ?? await db.posts.get(p.replyToId) : undefined); add(p); }
    const views = await buildViews(visible.filter(p => !p.replyToId), ids[0], hidden);
    views.sort((a, b) => heatScore(b, now) - heatScore(a, now));
    for (const v of views) { if (chosen.size >= 18) break; add(v.post); }
    const final = await buildViews([...chosen.values()].sort((a, b) => a.createdAt - b.createdAt), ids[0], hidden);
    return final.map((view, i) => ({ alias: `p${i + 1}`, view, note: freshIds.has(view.post.id) ? "新" : undefined }));
}

// ── 回合 ──

export type TurnKind = "birth" | "react" | "char" | "npc" | "dm";
export type TickResult = { executed: number; turn?: TurnKind; error?: string };

/** 决定现在该不该调用模型、调用来做什么 */
export async function planTurn(state: TwAgentState, opts: { foreground: boolean; force?: boolean }, now: number): Promise<{ kind: TurnKind; count?: number } | null> {
    const used = await usageToday(state.worldId, now);
    if (used >= state.dailyCalls) return null;
    if (!opts.force) {
        if (!state.enabled) return null;
        if (state.failStreak && now - state.lastTurnAt < Math.min(2 * HOUR, 2 ** state.failStreak * MIN)) return null;
    }
    const npcs = (await db.agents.where("worldId").equals(state.worldId).toArray()).filter(a => a.kind === "npc" && a.status !== "archived");
    if (state.dirtyAt && now - state.dirtyAt >= 15_000) return { kind: "react" };
    if (npcs.length < state.npcTarget && (!npcs.length || now - state.lastBirthAt > 20 * HOUR)) return { kind: "birth", count: Math.min(npcs.length ? 2 : 6, state.npcTarget - npcs.length) };
    if (!opts.force) {
        if (used >= state.dailyCalls * (1 - REACTION_RESERVE)) return null;
        if (now - state.lastTurnAt < (opts.foreground ? 6 : 30) * MIN) return null;
    }
    return { kind: npcs.length && state.turnCount % 2 ? "npc" : "char" };
}

async function runTurn(world: TwWorld, state: TwAgentState, kind: Exclude<TurnKind, "birth">, deps: EngineDeps, spreadMs: number, now: number): Promise<void> {
    const char = await ensureCharAgent(world, now);
    const npcs = (await db.agents.where("worldId").equals(world.id).toArray()).filter(a => a.kind === "npc" && a.status !== "archived");
    const fresh = kind === "react"
        ? (await db.posts.where("[worldId+createdAt]").between(...between(world.id, state.dirtyAt! - MIN)).reverse().toArray()).filter(p => p.authorId === world.userAccountId || (p.authorId === world.coupleAccountId && p.signedBy === world.userAccountId))
        : [];
    let cast: TwAgent[];
    if (kind === "char") cast = [char];
    else if (kind === "npc") cast = weightedPick(npcs, 4, now);
    else {
        const addressed = await addressedBy(world, fresh);
        const direct = npcs.filter(a => addressed.has(a.accountId)).slice(0, 3);
        cast = [char, ...direct, ...weightedPick(npcs.filter(a => !direct.includes(a)), Math.max(0, 3 - direct.length), now)];
    }
    const participants = (await Promise.all(cast.map(buildParticipant))).filter((p): p is Participant => Boolean(p));
    const [user, couple] = await db.accounts.bulkGet([world.userAccountId, world.coupleAccountId]);
    if (!participants.length || !user || !couple) throw new TwitterError("世界数据不完整");
    const pool = await buildPool(world, cast, fresh, now);
    const charSource = deps.char(world);
    if (!charSource && cast.includes(char)) throw new TwitterError("找不到这个世界的角色卡，可能已被删除");
    const events = await db.events.where("worldId").equals(world.id).toArray();
    const active = activeEvents(events, now), canStart = npcs.length >= 3 && canStartEvent(events, now);
    const communities = await db.communities.where("worldId").equals(world.id).toArray();
    const rows = await db.members.where("worldId").equals(world.id).toArray();
    const handles = new Map(participants.map(p => [p.account.id, `@${p.account.handle}`]));
    const circles = communities.length ? `# 社区\n${communities.slice(0, 8).map(c => `「${c.name}」${c.about}${c.rules ? `（规则：${c.rules}）` : ""} 本轮已加入：${rows.filter(r => r.communityId === c.id).flatMap(r => handles.get(r.accountId) ?? []).join(" ") || "无"}`).join("\n")}\n兴趣相符的人可以用 {"type":"join","community":"社区名"} 加入；已加入的人发 post 时可带 "community":"社区名"，须遵守规则。` : "";
    const text = await deps.llm(buildTurnMessages({ world: [eventPrompt(active, canStart, now), circles, cast.length === 1 && cast[0] === char ? `如果有想单独对 @${user.handle} 说的话，可以用 {"type":"dm","text":""} 发一条私信，多数时候不需要。` : ""].filter(Boolean).join("\n\n"), participants, pool, char: charSource ?? { persona: "" }, user, couple, now, reacting: kind === "react" }), "Twitter 角色行为", 6000);
    const decisions = parseDecisions(text);
    if (!decisions) throw new TwitterError("模型没有按格式返回决定");

    const event = canStart ? parseEvent(parseJsonObject(text)?.event) : null;
    if (event) {
        const { hours, ...rest } = event;
        await db.events.add({ ...rest, id: newTwitterId("e"), worldId: world.id, startAt: now, endAt: now + hours * HOUR });
    }
    const turnId = newTwitterId("t");
    const postByAlias = new Map(pool.map(p => [p.alias, p.view.post]));
    const accounts = new Map((await db.accounts.where("worldId").equals(world.id).toArray()).map(a => [a.handleKey, a]));
    const queue: TwAction[] = [];
    await db.transaction("rw", db.agents, db.actions, db.memories, db.relations, db.relationHistory, async () => {
        for (const p of participants) {
            const id = p.account.id;
            const d = decisions.find(x => x.actor === p.account.handleKey);
            // 想过就算「活动过」，不一定要发言；休眠的人被点到即唤醒
            await db.agents.update(id, { lastActedAt: Date.now(), ...(p.agent.status === "dormant" && d?.actions.length ? { status: "active" as const } : {}) });
            if (!d) continue;
            let at = now + 5000 + Math.random() * spreadMs * 0.6;
            for (const raw of d.actions) {
                const action = toAction(raw, p, world, postByAlias, accounts, turnId, `${turnId}_${queue.length}`, at);
                if (action.status === "pending" && raw.community) {
                    const found = communities.find(c => c.name === raw.community);
                    if (found && action.asId === id) action.communityId = found.id;
                }
                if (action.type === "join" && !action.communityId) Object.assign(action, { status: "rejected", reason: "社区不存在" });
                queue.push(action);
                at += 8000 + Math.random() * spreadMs * 0.2;
            }
            if (d.memory) await remember(id, world.id, d.memory, d.importance, d.actions.flatMap(a => postByAlias.get(a.target ?? "")?.id ?? []), turnId);
            for (const f of d.feelings) {
                const other = accounts.get(f.to);
                if (!other || other.id === id || (!f.delta && !f.label)) continue;
                const old = await db.relations.get([id, other.id]);
                await db.relations.put({ worldId: world.id, fromId: id, toId: other.id, affinity: Math.max(-100, Math.min(100, (old?.affinity ?? 0) + f.delta)), label: f.label || old?.label || "", updatedAt: Date.now() });
                await db.relationHistory.add({ id: newTwitterId("h"), worldId: world.id, fromId: id, toId: other.id, delta: f.delta, reason: f.why, createdAt: Date.now() });
            }
        }
        await db.actions.bulkPut(queue);
    });
    await db.agentState.where("worldId").equals(world.id).modify(s => { s.turnCount += 1; if (kind === "react" && s.dirtyAt === state.dirtyAt) delete s.dirtyAt; });
}

function toAction(raw: RawAction, p: Participant, world: TwWorld, posts: Map<string, TwPost>, accounts: Map<string, TwAccount>, turnId: string, id: string, runAt: number): TwAction {
    const useCouple = p.agent.kind === "char" && raw.type === "post" && raw.account === "couple";
    const action: TwAction = { id, worldId: world.id, accountId: p.account.id, asId: useCouple ? world.coupleAccountId : p.account.id, turnId, type: raw.type as TwActionType, runAt, status: "pending" };
    const reject = (reason: string): TwAction => ({ ...action, status: "rejected", reason });
    if (!TYPES.has(raw.type)) return reject("不认识的动作");
    if (raw.type === "follow" || raw.type === "unfollow") {
        const target = accounts.get((raw.target ?? "").replace(/^@/, "").toLowerCase());
        if (!target) return reject("账号不存在");
        action.targetId = target.id;
    } else if (raw.type !== "post" && raw.type !== "status" && raw.type !== "join" && raw.type !== "dm") {
        const target = posts.get((raw.target ?? "").replace(/[[\]]/g, ""));
        if (!target) return reject("目标推文不存在");
        action.targetId = target.id;
    }
    if (raw.type === "dm") action.targetId = world.userAccountId;
    if (TEXT_TYPES.has(action.type) || raw.type === "status" || raw.type === "dm") {
        const text = (raw.text ?? "").replace(/^["“「]([^"”」]*)["”」]$/, "$1").trim();
        if (!text) return reject("没有正文");
        action.text = text;
    }
    if (raw.type === "vote") action.option = raw.option;
    return action;
}

async function remember(accountId: string, worldId: string, text: string, importance: number, sourcePostIds: string[], turnId: string): Promise<void> {
    const rows = await db.memories.where("[accountId+createdAt]").between(...between(accountId)).toArray();
    if (rows.some(m => similarity(m.text, text) > 0.75)) return;
    await db.memories.add({ id: newTwitterId("m"), worldId, accountId, text, importance, sourcePostIds: [...new Set(sourcePostIds)], turnId, createdAt: Date.now() });
    if (rows.length >= MEMORY_CAP) {
        const drop = [...rows].sort((a, b) => a.importance - b.importance || a.createdAt - b.createdAt).slice(0, rows.length - MEMORY_CAP + 1);
        await db.memories.bulkDelete(drop.map(m => m.id));
    }
}

/** 二元组重合度，用来挡住重复发言 */
export function similarity(a: string, b: string): number {
    const grams = (s: string) => { const t = s.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, ""); return new Set(t.length < 2 ? [t] : Array.from({ length: t.length - 1 }, (_, i) => t.slice(i, i + 2))); };
    const x = grams(a), y = grams(b);
    let same = 0;
    for (const g of x) if (y.has(g)) same += 1;
    return same * 2 / (x.size + y.size || 1);
}

// ── 执行 ──

async function checkText(action: TwAction): Promise<void> {
    if (action.text!.length > TW_SHORT_LIMIT) throw new TwitterError("超过 280 字");
    const agent = await db.agents.get(action.accountId);
    const since = new Date(action.runAt); since.setHours(0, 0, 0, 0);
    const today = await db.actions.where("[accountId+runAt]").between([action.accountId, since.getTime()], [action.accountId, action.runAt]).filter(a => a.status === "done" && TEXT_TYPES.has(a.type)).count();
    if (today >= DAILY_TEXTS[agent?.kind ?? "npc"]) throw new TwitterError("今天说得够多了");
    const own = await db.posts.where("[authorId+createdAt]").between(...between(action.asId)).reverse().limit(30).toArray();
    const others = await db.posts.where("[worldId+createdAt]").between(...between(action.worldId)).reverse().limit(60).toArray();
    if (own.some(p => similarity(p.text, action.text!) > 0.7) || (action.text!.length >= 6 && others.some(p => similarity(p.text, action.text!) > 0.85))) throw new TwitterError("与已有推文重复");
    if (action.type === "reply" && await db.posts.where("replyToId").equals(action.targetId!).filter(p => p.authorId === action.asId).count()) throw new TwitterError("已经回复过了");
}

async function perform(action: TwAction): Promise<void> {
    const who = asAgent(action.accountId);
    const { asId, targetId, text, runAt: at } = action;
    const agent = await db.agents.get(action.accountId);
    if (agent?.status === "archived") throw new TwitterError("角色已归档");
    if (TEXT_TYPES.has(action.type)) await checkText(action);
    switch (action.type) {
        // 推文 id 由动作 id 推出：重复执行同一个动作不会发两条
        case "post":
            // 共同账号需要 User 审批
            if (asId !== action.accountId) { await db.submissions.put({ id: action.id, worldId: action.worldId, text: text!, status: "pending", createdAt: at }); return; }
            await createPost(who, { id: `p_${action.id}`, accountId: asId, text: text!, communityId: action.communityId, at }); return;
        case "reply": await createPost(who, { id: `p_${action.id}`, accountId: asId, text: text!, replyToId: targetId, at }); return;
        case "quote": await createPost(who, { id: `p_${action.id}`, accountId: asId, text: text!, quoteOfId: targetId, at }); return;
        case "join": await setMembership(who, asId, action.communityId!, true); return;
        case "dm": {
            if (agent?.kind !== "char") throw new TwitterError("只有 Char 会主动私信");
            await sendProactiveDm(asId, targetId!, text!, at); return;
        }
        case "like": await setLike(who, asId, targetId!, true, at); return;
        case "repost": {
            if ((await db.posts.get(targetId!))?.authorId === asId) throw new TwitterError("不转发自己的推文");
            await setRepost(who, asId, targetId!, true, at); return;
        }
        case "vote": await votePoll(who, asId, targetId!, action.option ?? -1); return;
        case "follow": await setFollow(who, asId, targetId!, true); return;
        case "unfollow": {
            if (agent?.kind === "char" && (await db.accounts.get(targetId!))?.kind === "couple") throw new TwitterError("共同经营的账号不能取关");
            await setFollow(who, asId, targetId!, false); return;
        }
        case "status": {
            const last = await db.actions.where("[accountId+runAt]").between([action.accountId, at - 3 * DAY], [action.accountId, at]).filter(a => a.type === "status" && a.status === "done").count();
            if (last) throw new TwitterError("最近刚改过简介");
            const account = (await db.accounts.get(asId))!;
            await updateProfile(who, asId, { ...account, bio: text!.slice(0, 160) });
        }
    }
}

export async function executeDue(worldId: string, now = Date.now()): Promise<number> {
    const due = await db.actions.where("[worldId+status+runAt]").between([worldId, "pending", 0], [worldId, "pending", now], true, true).toArray();
    let done = 0;
    for (const action of due) {
        try { await perform(action); await db.actions.update(action.id, { status: "done" }); done += 1; }
        catch (e) {
            if (!(e instanceof TwitterError)) console.error("[Twitter] action failed", e);
            await db.actions.update(action.id, { status: "rejected", reason: e instanceof TwitterError ? e.message : "执行出错" });
        }
    }
    return done;
}

/** 网页关着时没有代码在跑：回来后按过去的时间点补演，只用日常额度 */
async function catchUp(world: TwWorld, state: TwAgentState, deps: EngineDeps, now: number): Promise<number> {
    const last = state.lastTickAt ?? state.lastTurnAt;
    const times = state.enabled ? catchUpTimes(last, now) : [];
    // 先推进时钟：中途关掉页面也不会重复补演
    if (times.length || now - last > 5 * MIN) await db.agentState.update(world.id, { lastTickAt: now, ...(times.length ? { awayFrom: state.awayFrom ?? last } : {}) });
    let executed = 0;
    for (const [i, at] of times.entries()) {
        if (await usageToday(world.id, now) >= state.dailyCalls * (1 - REACTION_RESERVE) || !await reserveCall(state, now)) break;
        const hasNpc = await db.agents.where("worldId").equals(world.id).filter(a => a.kind === "npc" && a.status !== "archived").count();
        try {
            await runTurn(world, state, hasNpc && i % 2 === 0 ? "npc" : "char", deps, 20 * MIN, at);
            await settle(world.id, now);
        } catch (e) {
            await settle(world.id, now, e instanceof Error ? e.message : String(e));
            break;
        }
        executed += await executeDue(world.id, now);
    }
    return executed;
}

/** 回私信单独调用：提示词里只有这一个角色和这一段对话，别的角色看不到 */
async function replyDm(world: TwWorld, state: TwAgentState, deps: EngineDeps, force: boolean, now: number): Promise<TickResult | null> {
    if (!force && (!state.enabled || (state.failStreak && now - state.lastTurnAt < 2 * MIN))) return null;
    const message = pendingDm(await db.messages.where("worldId").equals(world.id).toArray(), world.userAccountId);
    if (!message) return null;
    const agent = message.toId === world.charAccountId ? await ensureCharAgent(world, now) : await db.agents.get(message.toId);
    const account = await db.accounts.get(message.toId);
    if (!account || agent?.status === "archived" || (!agent && account.kind !== "npc")) return null;
    if (!await reserveCall(state, now)) return null;
    try {
        const persona = !agent ? account.bio || "一个偶尔刷到帖子的普通网友" : agent.kind === "char" ? deps.char(world)?.persona : [agent.job, agent.persona, agent.background, agent.voice && `说话方式：${agent.voice}`, agent.boundary && `不愿谈：${agent.boundary}`].filter(Boolean).join("\n");
        if (!persona) throw new TwitterError("找不到这个角色的设定");
        const [history, relation, user] = await Promise.all([thread(message.fromId, account.id), db.relations.get([account.id, world.userAccountId]), db.accounts.get(world.userAccountId)]);
        const text = await deps.llm([
            { role: "system", content: `你是社交网络用户 ${account.name}（@${account.handle}），正在回私信。保持自己的性格和说话方式，不必迎合对方，也可以不回。只根据设定和对话内容，不要编造共同经历。只输出 JSON：{"reply":"回复内容，不想回就留空"}` },
            { role: "user", content: `# 你的设定\n${persona}\n\n对方是 ${user?.name}，你们的关系：${relation?.label || "不熟"}\n\n# 最近的私信\n${history.slice(-20).map(m => `${m.fromId === account.id ? "你" : "对方"}：${m.text || "[图片]"}`).join("\n")}` },
        ], "Twitter 私信回复", 2000);
        const root = parseJsonObject(text);
        if (!root || typeof root.reply !== "string") throw new TwitterError("模型没有按格式回复私信");
        await markRead(account.id, message.fromId);
        if (root.reply.trim()) await sendDm(account.id, message.fromId, root.reply);
        await settle(world.id, now);
        return { executed: 0, turn: "dm" };
    } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        await settle(world.id, now, error);
        return { executed: 0, turn: "dm", error };
    }
}

/** 调度器每次心跳对每个世界调用一次。调用方负责保证不并发 */
export async function tickWorld(world: TwWorld, deps: EngineDeps, opts: { foreground: boolean; force?: boolean }): Promise<TickResult> {
    const now = deps.now?.() ?? Date.now();
    let state = await ensureState(world.id);
    let executed = await executeDue(world.id, now);
    executed += await catchUp(world, state, deps, now);
    state = await ensureState(world.id);
    const dm = await replyDm(world, state, deps, Boolean(opts.force), now);
    if (dm) return { ...dm, executed };
    const plan = await planTurn(state, opts, now);
    if (!plan || !await reserveCall(state, now)) return { executed };
    try {
        if (plan.kind === "birth") {
            await birthNpcs(world, plan.count!, deps);
            await db.agentState.update(world.id, { lastBirthAt: now });
            await runLifecycle(world.id, now);
            // 新人到齐后马上有第一轮活动，不必再等一个间隔
            await settle(world.id, 0);
        } else {
            const spread = plan.kind === "react" ? 50_000 : opts.force ? 30_000 : (opts.foreground ? 5 : 25) * MIN;
            await runTurn(world, state, plan.kind, deps, spread, now);
            await settle(world.id, now);
        }
        return { executed, turn: plan.kind };
    } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        await settle(world.id, now, message);
        return { executed, turn: plan.kind, error: message };
    }
}
