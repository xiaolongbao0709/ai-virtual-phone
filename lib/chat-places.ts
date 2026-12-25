// 异地模式：虚拟地点给角色看，真实地点用来取天气和时区（填了虚拟地点就不发给模型）
import { kvGet, kvSet } from "./kv-db";

export type ChatPlaces = { enabled: boolean; userVirtual: string; userReal: string; charVirtual: string; charReal: string; noTimeDiff: boolean; showBar: boolean };
const EMPTY: ChatPlaces = { enabled: false, userVirtual: "", userReal: "", charVirtual: "", charReal: "", noTimeDiff: false, showBar: true };
const key = (sessionId: string) => `chat-places:${sessionId}`;

export function loadPlaces(sessionId: string): ChatPlaces {
    try { return { ...EMPTY, ...JSON.parse(kvGet(key(sessionId)) || "{}") }; } catch { return EMPTY; }
}
export function savePlaces(sessionId: string, places: ChatPlaces) { kvSet(key(sessionId), JSON.stringify(places)); }

export type WeatherSource = { provider: "open-meteo" | "wttr" | "openweather"; key: string };
export function loadWeatherSource(): WeatherSource {
    try { return { provider: "open-meteo", key: "", ...JSON.parse(kvGet("weather-source") || "{}") }; } catch { return { provider: "open-meteo", key: "" }; }
}
export function saveWeatherSource(source: WeatherSource) { kvSet("weather-source", JSON.stringify(source)); }

export type Weather = { text: string; timeZone: string };
const cache = new Map<string, { at: number; data: Weather }>();

async function get(url: string) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 5000);
    try {
        const res = await fetch(url, { signal: abort.signal });
        if (!res.ok) throw new Error(`天气服务返回 ${res.status}`);
        return await res.json();
    } finally { clearTimeout(timer); }
}

const describe = (code: number) =>
    code === 0 ? "晴" : code <= 2 ? "多云" : code === 3 ? "阴" : code <= 48 ? "有雾" : code <= 57 ? "毛毛雨"
        : code <= 67 ? "下雨" : code <= 77 ? "下雪" : code <= 82 ? "阵雨" : code <= 86 ? "阵雪" : "雷雨";

/** 时区统一用 Open-Meteo 的地名查询，天气按所选接口取；缓存 30 分钟 */
export async function fetchWeather(place: string): Promise<Weather> {
    const name = place.trim();
    const { provider, key: apiKey } = loadWeatherSource();
    const cacheKey = `${provider}:${apiKey}:${name}`;
    const hit = cache.get(cacheKey);
    if (hit && Date.now() - hit.at < 30 * 60_000) return hit.data;
    const geo = (await get(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=zh&name=${encodeURIComponent(name)}`)).results?.[0];
    if (!geo) throw new Error(`找不到地点「${name}」，试试拼音或英文`);
    const format = (desc: string, temp: unknown) => `${desc}，${Math.round(Number(temp))}°C`;
    let text: string;
    if (provider === "wttr") {
        const now = (await get(`https://wttr.in/${geo.latitude},${geo.longitude}?format=j1&lang=zh`)).current_condition[0];
        text = format(now.lang_zh?.[0]?.value || now.weatherDesc[0].value, now.temp_C);
    } else if (provider === "openweather") {
        if (!apiKey.trim()) throw new Error("OpenWeather 需要填写 key");
        const now = await get(`https://api.openweathermap.org/data/2.5/weather?lat=${geo.latitude}&lon=${geo.longitude}&units=metric&lang=zh_cn&appid=${encodeURIComponent(apiKey.trim())}`);
        text = format(now.weather[0].description, now.main.temp);
    } else {
        const now = (await get(`https://api.open-meteo.com/v1/forecast?latitude=${geo.latitude}&longitude=${geo.longitude}&current=temperature_2m,weather_code&timezone=auto`)).current;
        text = format(describe(now.weather_code), now.temperature_2m);
    }
    const data = { text, timeZone: String(geo.timezone) };
    cache.set(cacheKey, { at: Date.now(), data });
    return data;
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
