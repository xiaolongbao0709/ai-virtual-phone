// 专注成就：由锁机记录算出，解锁过的会一直保留
import { kvGet, kvSet } from "./kv-db";
import { askCharacter } from "./character-voice";
import { lockPartners, type LockHistory } from "./app-lock";

const minutes = (h: LockHistory) => (h.end - h.start) / 60_000;

/** 有过完成记录的最长连续天数 */
function streak(done: LockHistory[]) {
    const days = [...new Set(done.map(h => new Date(h.start).setHours(0, 0, 0, 0)))].sort((a, b) => a - b);
    let best = 0, run = 0;
    days.forEach((day, i) => {
        run = i && Math.round((day - days[i - 1]) / 86_400_000) === 1 ? run + 1 : 1;
        best = Math.max(best, run);
    });
    return best;
}

export const ACHIEVEMENTS: { id: string; title: string; desc: string; test: (done: LockHistory[]) => boolean }[] = [
    { id: "first", title: "第一步", desc: "完成 1 次专注", test: d => d.length >= 1 },
    { id: "ten", title: "渐入佳境", desc: "完成 10 次专注", test: d => d.length >= 10 },
    { id: "hour", title: "沉下心", desc: "单次专注满 60 分钟", test: d => d.some(h => minutes(h) >= 60) },
    { id: "calm", title: "心无旁骛", desc: "25 分钟以上一次都没偷看", test: d => d.some(h => minutes(h) >= 25 && h.attempts === 0) },
    { id: "streak3", title: "三天不断", desc: "连续 3 天完成专注", test: d => streak(d) >= 3 },
    { id: "streak7", title: "一周全勤", desc: "连续 7 天完成专注", test: d => streak(d) >= 7 },
    { id: "total10", title: "十小时", desc: "累计专注 10 小时", test: d => d.reduce((s, h) => s + minutes(h), 0) >= 600 },
];

export type Earned = Record<string, { at: number; note?: string; from?: string }>;
const KEY = "app-lock-achievements-v1";

export function updateEarned(history: LockHistory[]): Earned {
    const earned: Earned = JSON.parse(kvGet(KEY) || "{}");
    const done = history.filter(h => h.completed);
    const fresh = ACHIEVEMENTS.filter(a => !earned[a.id] && a.test(done));
    for (const a of fresh) earned[a.id] = { at: Date.now() };
    if (fresh.length) kvSet(KEY, JSON.stringify(earned));
    return earned;
}

export async function claimReward(id: string, sessionId: string): Promise<Earned> {
    const partner = lockPartners().find(p => p.sessionId === sessionId);
    const achievement = ACHIEVEMENTS.find(a => a.id === id);
    if (!partner || !achievement) throw new Error("请先选一个监督角色");
    const note = await askCharacter(partner.character,
        "对方在你的监督下达成了一个专注成就。按你的性格写一段评语，并许给 TA 一个小奖励。100 字以内，直接对 TA 说。",
        `成就：${achievement.title}（${achievement.desc}）`);
    const earned: Earned = JSON.parse(kvGet(KEY) || "{}");
    earned[id] = { ...earned[id], note: note.trim(), from: partner.character.name };
    kvSet(KEY, JSON.stringify(earned));
    return earned;
}
