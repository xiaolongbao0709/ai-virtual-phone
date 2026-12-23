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
