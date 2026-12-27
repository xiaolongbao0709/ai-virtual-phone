// 天气接口：聊天里的地点天气和工具箱的“天气查询”共用。选中的接口失败时自动换下一个
import { kvGet, kvSet } from "./kv-db";

export const WEATHER_PROVIDERS = [
    { id: "open-meteo", name: "Open-Meteo（免 key，非商业）", needsKey: false },
    { id: "wttr", name: "wttr.in（免 key）", needsKey: false },
    { id: "qweather", name: "和风天气", needsKey: true },
    { id: "openweather", name: "OpenWeather", needsKey: true },
    { id: "weatherapi", name: "WeatherAPI", needsKey: true },
] as const;
export type WeatherProvider = typeof WEATHER_PROVIDERS[number]["id"];
/** key 是旧版本只给 OpenWeather 用的字段，读取时并进 keys */
export type WeatherSource = { provider: WeatherProvider; key?: string; keys: Partial<Record<WeatherProvider, string>>; qweatherHost: string };

export function loadWeatherSource(): WeatherSource {
    const base: WeatherSource = { provider: "open-meteo", keys: {}, qweatherHost: "" };
    try {
        const { key, ...saved } = JSON.parse(kvGet("weather-source") || "{}");
        const next: WeatherSource = { ...base, ...saved };
        if (key && !next.keys.openweather) next.keys = { ...next.keys, openweather: key };
        return next;
    } catch { return base; }
}
export function saveWeatherSource(source: WeatherSource) { kvSet("weather-source", JSON.stringify(source)); }

export type Weather = { text: string; timeZone: string; detail: string; source: string };
type Now = { desc: string; temp: unknown; feels?: unknown; humidity?: unknown; timeZone?: string };
type Geo = { latitude: number; longitude: number; timezone: string; name: string };

async function get(url: string, headers?: Record<string, string>, signal?: AbortSignal) {
    const abort = new AbortController();
    const stop = () => abort.abort();
    const timer = setTimeout(stop, 5000);
    signal?.addEventListener("abort", stop);
    try {
        const res = await fetch(url, { headers, signal: abort.signal });
        if (!res.ok) throw new Error(`返回 ${res.status}`);
        return await res.json();
    } finally { clearTimeout(timer); signal?.removeEventListener("abort", stop); }
}

const describe = (code: number) =>
    code === 0 ? "晴" : code <= 2 ? "多云" : code === 3 ? "阴" : code <= 48 ? "有雾" : code <= 57 ? "毛毛雨"
        : code <= 67 ? "下雨" : code <= 77 ? "下雪" : code <= 82 ? "阵雨" : code <= 86 ? "阵雪" : "雷雨";

async function query(id: WeatherProvider, name: string, geo: Geo | undefined, source: WeatherSource, signal?: AbortSignal): Promise<Now> {
    const key = encodeURIComponent(source.keys[id]?.trim() || "");
    // wttr 和 WeatherAPI 认地名；其余必须先查到经纬度
    const at = geo ? `${geo.latitude},${geo.longitude}` : encodeURIComponent(name);
    if (id === "wttr") {
        const now = (await get(`https://wttr.in/${at}?format=j1&lang=zh`, undefined, signal)).current_condition[0];
        return { desc: now.lang_zh?.[0]?.value || now.weatherDesc[0].value, temp: now.temp_C, feels: now.FeelsLikeC, humidity: now.humidity };
    }
    if (id === "weatherapi") {
        const data = await get(`https://api.weatherapi.com/v1/current.json?key=${key}&q=${at}&lang=zh`, undefined, signal);
        const now = data.current;
        return { desc: now.condition.text, temp: now.temp_c, feels: now.feelslike_c, humidity: now.humidity, timeZone: data.location.tz_id };
    }
    if (!geo) throw new Error("查不到这个地点的经纬度");
    if (id === "qweather") {
        const host = source.qweatherHost.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
        if (!host) throw new Error("需要填写 API Host");
        const now = await get(`https://${host}/weather/v1/current/${geo.latitude.toFixed(2)}/${geo.longitude.toFixed(2)}?lang=zh`, { "X-QW-Api-Key": source.keys.qweather!.trim() }, signal);
        return { desc: now.condition.text, temp: now.temperature.value, feels: now.feelsLike?.value, humidity: now.humidity === undefined ? undefined : Math.round(now.humidity * 100) };
    }
    if (id === "openweather") {
        const now = await get(`https://api.openweathermap.org/data/2.5/weather?lat=${geo.latitude}&lon=${geo.longitude}&units=metric&lang=zh_cn&appid=${key}`, undefined, signal);
        return { desc: now.weather[0].description, temp: now.main.temp, feels: now.main.feels_like, humidity: now.main.humidity };
    }
    const now = (await get(`https://api.open-meteo.com/v1/forecast?latitude=${geo.latitude}&longitude=${geo.longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code&timezone=auto`, undefined, signal)).current;
    return { desc: describe(now.weather_code), temp: now.temperature_2m, feels: now.apparent_temperature, humidity: now.relative_humidity_2m };
}

const cache = new Map<string, { at: number; data: Weather }>();

/** 先用选中的接口，再依次试其他能用的（免 key 的和填了 key 的）；缓存 30 分钟 */
export async function lookupWeather(place: string, source = loadWeatherSource(), signal?: AbortSignal): Promise<Weather> {
    const name = place.trim();
    const cacheKey = `${JSON.stringify(source)}:${name}`;
    const hit = cache.get(cacheKey);
    if (hit && Date.now() - hit.at < 30 * 60_000) return hit.data;
    const geo: Geo | undefined = await get(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=zh&name=${encodeURIComponent(name)}`, undefined, signal)
        .then(r => r.results?.[0], () => undefined);
    const order = [...WEATHER_PROVIDERS].sort((a, b) => Number(b.id === source.provider) - Number(a.id === source.provider))
        .filter(p => !p.needsKey || source.keys[p.id]?.trim());
    const errors: string[] = [];
    const chosen = WEATHER_PROVIDERS.find(p => p.id === source.provider);
    if (chosen?.needsKey && !source.keys[chosen.id]?.trim()) errors.push(`${chosen.name}：没有填 key`);
    for (const p of order) {
        signal?.throwIfAborted();
        try {
            const now = await query(p.id, name, geo, source, signal);
            const timeZone = geo?.timezone || now.timeZone;
            if (!timeZone) throw new Error("查不到时区");
            const text = `${now.desc}，${Math.round(Number(now.temp))}°C`;
            const extra = [now.feels === undefined ? "" : `体感 ${Math.round(Number(now.feels))}°C`, now.humidity === undefined ? "" : `湿度 ${now.humidity}%`];
            const data = { text, timeZone, detail: [text, ...extra].filter(Boolean).join("，"), source: p.name.replace(/（.*/, "") };
            cache.set(cacheKey, { at: Date.now(), data });
            return data;
        } catch (err) {
            errors.push(`${p.name.replace(/（.*/, "")}：${err instanceof Error ? err.message : "请求失败"}`);
        }
    }
    throw new Error(`查不到「${name}」的天气，试试拼音或英文（${errors.join("；")}）`);
}
