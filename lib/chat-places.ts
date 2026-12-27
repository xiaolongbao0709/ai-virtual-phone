// 异地模式：虚拟地点给角色看，真实地点用来取天气和时区（填了虚拟地点就不发给模型）
import { kvGet, kvSet } from "./kv-db";
import { lookupWeather } from "./weather";

export type ChatPlaces = { enabled: boolean; userVirtual: string; userReal: string; charVirtual: string; charReal: string; noTimeDiff: boolean; showBar: boolean };
const EMPTY: ChatPlaces = { enabled: false, userVirtual: "", userReal: "", charVirtual: "", charReal: "", noTimeDiff: false, showBar: true };
const key = (sessionId: string) => `chat-places:${sessionId}`;

export function loadPlaces(sessionId: string): ChatPlaces {
    try { return { ...EMPTY, ...JSON.parse(kvGet(key(sessionId)) || "{}") }; } catch { return EMPTY; }
}
export function savePlaces(sessionId: string, places: ChatPlaces) { kvSet(key(sessionId), JSON.stringify(places)); }

export { loadWeatherSource, saveWeatherSource, type Weather, type WeatherSource } from "./weather";
export const fetchWeather = (place: string) => lookupWeather(place);

async function get(url: string) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 5000);
    try {
        const res = await fetch(url, { signal: abort.signal });
        if (!res.ok) throw new Error(`天气服务返回 ${res.status}`);
        return await res.json();
    } finally { clearTimeout(timer); }
}

export async function placesPrompt(sessionId: string, timeAware: boolean): Promise<string> {
    const p = loadPlaces(sessionId);
    if (!p.enabled) return "";
    const load = (real: string) => real.trim() ? fetchWeather(real).catch(() => null) : null;
    const [user, char] = await Promise.all([load(p.userReal), load(p.charReal)]);
    const lines = ["### 异地设定", "你和用户身处两地。提到地点时只用下面的地点名。"];
    // 没填虚拟地点时直接用真实地点的名字
    const userName = p.userVirtual.trim() || p.userReal.trim();
    const charName = p.charVirtual.trim() || p.charReal.trim();
    if (userName) lines.push(`用户所在地：${userName}`);
    if (charName) lines.push(`你所在地：${charName}`);
    if (user) lines.push(`用户那边现在的天气：${user.text}`);
    if (char) lines.push(`你那边现在的天气：${char.text}`);
    if (timeAware) {
        if (p.noTimeDiff) lines.push("两地不计时差，你的时间和用户一致。");
        else if (char) {
            const local = new Intl.DateTimeFormat("zh-CN", { timeZone: char.timeZone, month: "long", day: "numeric", weekday: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
            lines.push(`你当地时间：${local}。你的作息以这个时间为准。`);
        }
    }
    return lines.join("\n");
}

/** 今天最高温比昨天低了几度 */
export async function temperatureDrop(place: string): Promise<number> {
    const geo = (await get(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=zh&name=${encodeURIComponent(place.trim())}`)).results?.[0];
    if (!geo) return 0;
    const [before, today] = (await get(`https://api.open-meteo.com/v1/forecast?latitude=${geo.latitude}&longitude=${geo.longitude}&daily=temperature_2m_max&past_days=1&forecast_days=1&timezone=auto`)).daily.temperature_2m_max;
    return Math.round(before - today);
}

/** 群聊沿用各成员单聊里的地点；members 按群成员顺序，sessionId 是各自的单聊 */
export async function groupPlacesPrompt(members: { name: string; sessionId?: string }[], timeAware: boolean, spectator: boolean): Promise<string> {
    const list = members.flatMap(m => {
        const p = m.sessionId ? loadPlaces(m.sessionId) : EMPTY;
        return p.enabled ? [{ name: m.name, p }] : [];
    });
    const weather = async (real: string) => real.trim() ? fetchWeather(real).catch(() => null) : null;
    const lines: string[] = [];
    const mine = spectator ? undefined : list.find(m => m.p.userVirtual.trim() || m.p.userReal.trim())?.p;
    if (mine) {
        const now = await weather(mine.userReal);
        lines.push(`用户所在地：${mine.userVirtual.trim() || mine.userReal.trim()}${now ? `，天气${now.text}` : ""}`);
    }
    for (const { name, p } of list) {
        const place = p.charVirtual.trim() || p.charReal.trim();
        if (!place) continue;
        const now = await weather(p.charReal);
        let line = `${name}所在地：${place}${now ? `，天气${now.text}` : ""}`;
        if (timeAware && p.noTimeDiff) line += "，与用户不计时差";
        else if (timeAware && now) line += `，当地时间${new Intl.DateTimeFormat("zh-CN", { timeZone: now.timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date())}`;
        lines.push(line);
    }
    return lines.length ? ["### 群成员所在地", "提到地点时只用下面的地点名，各人按自己的当地时间作息。", ...lines].join("\n") : "";
}
