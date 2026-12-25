// 角色因天气主动发消息：走定时唤醒，每个会话每天最多一次
import { kvGet, kvSet } from "./kv-db";
import { loadChatSessions } from "./chat-storage";
import { fetchWeather, loadPlaces, temperatureDrop } from "./chat-places";
import { loadTimedWakeSchedules, saveTimedWakeSchedule } from "./timed-wake-storage";

let last = 0;
let running = false;
export async function pollWeatherCare(now: number) {
    const hour = new Date(now).getHours();
    if (running || now - last < 30 * 60_000 || hour < 8 || hour >= 22) return;
    last = now; running = true;
    try {
        for (const s of loadChatSessions()) {
            const p = loadPlaces(s.id);
            if (s.isGroup || !p.enabled) continue;
            const key = `weather-care:${s.id}`;
            const state: { day?: string; wet?: string } = JSON.parse(kvGet(key) || "{}");
            const day = new Date(now).toDateString();
            const reasons: string[] = [];
            let wet = "";
            for (const [who, place] of [["对方（用户）那边", p.userReal], ["你那边", p.charReal]]) {
                if (!place.trim()) continue;
                try {
                    const { text } = await fetchWeather(place);
                    if (/[雨雪]/.test(text)) { wet += who; if (!state.wet?.includes(who)) reasons.push(`${who}现在${text}`); }
                    const drop = await temperatureDrop(place);
                    if (drop >= 5) reasons.push(`${who}今天比昨天降温约 ${drop} 度`);
                } catch { /* 查不到天气就跳过 */ }
            }
            // 已有别的定时消息时不覆盖，下一轮再看
            const send = reasons.length > 0 && state.day !== day && !loadTimedWakeSchedules().some(t => t.sessionId === s.id);
            if (send) saveTimedWakeSchedule({ id: `weather:${s.id}:${now}`, sessionId: s.id, characterId: s.contactId, fireAt: now, createdAt: now, delayMinutes: 0, source: "tool", intent: `${reasons.join("；")}。主动发消息关心一下对方，自然简短。` });
            // 想发但被占用时保留旧的下雨状态，避免漏掉
            if (send || !reasons.length || state.day === day) kvSet(key, JSON.stringify({ day: send ? day : state.day, wet }));
        }
    } finally { running = false; }
}
