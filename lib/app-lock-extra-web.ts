// 一键专注方案和 TA 写的周报：纯网页功能
import { kvGet, kvSet } from "./kv-db";
import { askCharacter } from "./character-voice";
import { lockPartners, type LockHistory } from "./app-lock";

export type LockPreset = { id: string; name: string; minutes: number; sessionId: string; task: string };
const PRESET_KEY = "app-lock-presets-v1";
export const loadPresets = (): LockPreset[] => JSON.parse(kvGet(PRESET_KEY) || "[]");
export const savePresets = (presets: LockPreset[]) => kvSet(PRESET_KEY, JSON.stringify(presets));

export type WeekReport = { at: number; from: string; text: string };
const REPORT_KEY = "app-lock-week-report-v1";
export const loadReport = (): WeekReport | null => JSON.parse(kvGet(REPORT_KEY) || "null");

export async function writeWeekReport(history: LockHistory[], sessionId: string): Promise<WeekReport> {
    const partner = lockPartners().find(p => p.sessionId === sessionId);
    if (!partner) throw new Error("请先在上面选一个监督角色");
    const since = new Date().setHours(0, 0, 0, 0) - 6 * 86_400_000;
    const week = history.filter(h => h.start >= since);
    if (!week.length) throw new Error("最近 7 天还没有专注记录");
    const lines = week.map(h => `${new Date(h.start).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}，${Math.round((h.end - h.start) / 60_000)} 分钟，偷看 ${h.attempts} 次，${h.completed ? "坚持到底" : "提前解除"}`);
    const text = await askCharacter(partner.character,
        "给对方写一份本周专注总结：做得好的地方、要注意的地方、下周的一个小目标。按你的性格直接对 TA 说，200 字以内，只根据给出的记录。",
        lines.join("\n"));
    const report = { at: Date.now(), from: partner.character.name, text: text.trim() };
    kvSet(REPORT_KEY, JSON.stringify(report));
    return report;
}
