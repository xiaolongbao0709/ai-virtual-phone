// lib/twitter-world.ts
// 第三阶段：世界时钟与事件的纯规则（不依赖数据库，可单独测试）。
import type { TwEvent } from "./twitter-types";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const AWAY_GAP = 2 * HOUR;
const EVENT_COOLDOWN = 12 * HOUR;

/** 离开期间要补演的时间点（从早到晚）：最多 3 轮，只回看 24 小时，避免一次烧光额度 */
export function catchUpTimes(last: number, now: number): number[] {
    if (!last || now - last < AWAY_GAP) return [];
    const from = Math.max(last, now - DAY), to = now - 30 * MIN;
    const count = Math.min(3, Math.floor((now - from) / AWAY_GAP));
    return Array.from({ length: count }, (_, i) => Math.round(from + (to - from) * (i + 1) / (count + 1)));
}

export function eventPhase(event: TwEvent, now: number): "刚开始" | "发酵中" | "尾声" | "已结束" {
    if (now >= event.endAt) return "已结束";
    const done = (now - event.startAt) / (event.endAt - event.startAt);
    return done < 0.25 ? "刚开始" : done < 0.75 ? "发酵中" : "尾声";
}

export const activeEvents = (events: TwEvent[], at: number) => events.filter(e => e.startAt <= at && at < e.endAt);
export const canStartEvent = (events: TwEvent[], at: number) => events.every(e => at >= e.endAt + EVENT_COOLDOWN);

/** 模型给的事件一律当作不可信输入 */
export function parseEvent(raw: unknown): Pick<TwEvent, "title" | "tag" | "summary"> & { hours: number } | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    const text = (v: unknown, max: number) => typeof v === "string" ? v.trim().slice(0, max) : "";
    const title = text(r.title, 30), summary = text(r.summary, 200);
    const tag = text(r.tag, 40).replace(/[^\p{L}\p{N}_]/gu, "").slice(0, 20);
    if (!title || !summary || !tag) return null;
    const hours = Number(r.hours);
    return { title, tag, summary, hours: Number.isFinite(hours) ? Math.min(72, Math.max(6, hours)) : 24 };
}

export function eventPrompt(active: TwEvent[], canStart: boolean, now: number): string {
    if (active.length) return `# 网上正在发生\n${active.map(e => `#${e.tag} ${e.title}（${eventPhase(e, now)}）：${e.summary}`).join("\n")}\n感兴趣的人可以带话题标签参与，立场可以不同；不关心就忽略。不要编造事件的新事实。`;
    if (!canStart) return "";
    return `# 世界事件\n现在网上没有大事。如果合适，可以在 JSON 顶层另加 "event":{"title":"","tag":"不带#","summary":"发生了什么","hours":6到72}，写一件与任何角色的私事无关的公共话题（本地新闻、节日、娱乐、行业争论等）。多数时候不需要。`;
}

/** 历史热搜：过去几天（不含今天）每天参与人数最多的话题，全部来自真实推文 */
export function trendHistory(posts: { authorId: string; signedBy?: string; tagKeys: string[]; createdAt: number }[], now: number, days = 14) {
    const today = new Date(now).setHours(0, 0, 0, 0);
    const byDay = new Map<number, Map<string, Set<string>>>();
    for (const p of posts) {
        const day = new Date(p.createdAt).setHours(0, 0, 0, 0);
        if (day >= today || day < today - days * DAY) continue;
        const tags = byDay.get(day) ?? new Map<string, Set<string>>();
        byDay.set(day, tags);
        for (const key of p.tagKeys) {
            const tag = key.slice(key.indexOf("#") + 1);
            tags.set(tag, (tags.get(tag) ?? new Set()).add(p.signedBy ?? p.authorId));
        }
    }
    return [...byDay].filter(([, tags]) => tags.size).sort((a, b) => b[0] - a[0])
        .map(([day, tags]) => ({ day, tags: [...tags].map(([tag, who]) => ({ tag, people: who.size })).sort((a, b) => b.people - a.people).slice(0, 3) }));
}

/** 每个会话只看最后一条：发给 AI 且还没处理过的，才需要它回应 */
export function pendingDm<T extends { convId: string; fromId: string; createdAt: number; readAt?: number }>(messages: T[], userId: string): T | undefined {
    const last = new Map<string, T>();
    for (const m of [...messages].sort((a, b) => a.createdAt - b.createdAt)) last.set(m.convId, m);
    return [...last.values()].filter(m => m.fromId === userId && !m.readAt).sort((a, b) => a.createdAt - b.createdAt)[0];
}

/** 推荐加权：只用真实的关注与点赞记录 */
export const recommendBoost = (s: { followed: boolean; mutual: number; sharedTags: number }) =>
    1 + (s.followed ? 0.8 : 0) + Math.min(5, s.mutual) * 0.15 + Math.min(3, s.sharedTags) * 0.3;

type DailyPost = { id: string; authorId: string; createdAt: number; replyToId?: string };
/** 某一天的世界日报：只统计当天真实发生的记录，不含任何私信内容 */
export function buildDaily(input: {
    day: number; userId: string; charId: string; posts: DailyPost[];
    follows: { fromId: string; toId: string; createdAt: number }[];
    reactions: { postId: string; createdAt: number }[];
}) {
    const end = new Date(input.day); end.setDate(end.getDate() + 1);
    const on = (x: { createdAt: number }) => x.createdAt >= input.day && x.createdAt < end.getTime();
    const posts = input.posts.filter(on), follows = input.follows.filter(on);
    const score = new Map<string, number>();
    for (const r of input.reactions.filter(on)) score.set(r.postId, (score.get(r.postId) ?? 0) + 1);
    for (const p of posts) if (p.replyToId) score.set(p.replyToId, (score.get(p.replyToId) ?? 0) + 1);
    const author = new Map(input.posts.map(p => [p.id, p.authorId]));
    return {
        total: posts.length,
        charPosts: posts.filter(p => p.authorId === input.charId).map(p => p.id),
        charFollows: follows.filter(f => f.fromId === input.charId).map(f => f.toId),
        newFollowers: follows.filter(f => f.toId === input.userId).map(f => f.fromId),
        replies: posts.filter(p => p.replyToId && p.authorId !== input.userId && author.get(p.replyToId) === input.userId).map(p => p.id),
        hot: [...score].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id]) => id).filter(id => author.has(id)),
    };
}

export type AiTask = "daily" | "dm" | "birth";
export const taskOfLabel = (label: string): AiTask => label.includes("私信") ? "dm" : label.includes("新用户") ? "birth" : "daily";

const within = (v: unknown, min: number, max: number, fallback: number) => {
    const n = v === "" || v === undefined ? NaN : Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
/** 输出上限太小会让 JSON 被截断，所以最低 1000 */
export const cleanAiSettings = (s: { temperature?: unknown; maxTokens?: unknown; timeoutSec?: unknown }) => ({
    temperature: within(s.temperature, 0, 2, 0.95),
    maxTokens: Math.round(within(s.maxTokens, 1000, 32000, 8000)),
    timeoutSec: Math.round(within(s.timeoutSec, 20, 600, 180)),
});

/** 错误信息入库前抹掉密钥 */
export const redact = (text: string, secret?: string) => (secret ? text.split(secret).join("***") : text)
    .replace(/(sk-|Bearer\s+|key=)[A-Za-z0-9_\-.]{8,}/gi, "$1***").slice(0, 300);

export function summarizeLogs(logs: { at: number; ok: boolean; input: number; output: number }[], since: number) {
    return logs.filter(l => l.at >= since).reduce((s, l) => ({ calls: s.calls + 1, failed: s.failed + (l.ok ? 0 : 1), input: s.input + l.input, output: s.output + l.output }), { calls: 0, failed: 0, input: 0, output: 0 });
}
