"use client";
import { useState } from "react";
import { fetchWeather, loadPlaces, loadWeatherSource, savePlaces, saveWeatherSource, type ChatPlaces, type WeatherSource } from "@/lib/chat-places";

const input = { width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid var(--c-input-border)", background: "var(--c-input)", color: "var(--c-text)" };
const line = { display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%" } as const;

export function ChatPlacesSettings({ sessionId }: { sessionId: string }) {
    const [p, setP] = useState(() => loadPlaces(sessionId));
    const [result, setResult] = useState("");
    const [open, setOpen] = useState(false);
    const [source, setSource] = useState(loadWeatherSource);
    const saveSource = (patch: Partial<WeatherSource>) => { const next = { ...source, ...patch }; setSource(next); saveWeatherSource(next); setResult(""); };
    const save = (patch: Partial<ChatPlaces>) => { const next = { ...p, ...patch }; setP(next); savePlaces(sessionId, next); };
    const field = (name: "userVirtual" | "userReal" | "charVirtual" | "charReal", label: string, hint: string) => (
        <label style={{ width: "100%" }}>
            <span className="menu-desc">{label}</span>
            <input style={input} value={p[name]} placeholder={hint} onChange={e => save({ [name]: e.target.value })} />
        </label>
    );
    const test = async () => {
        setResult("获取中…");
        const one = async (who: string, real: string) => {
            if (!real.trim()) return `${who}：未填真实地点`;
            try { const w = await fetchWeather(real); return `${who}：${w.text}（${w.timeZone}）`; }
            catch (e) { return `${who}：${e instanceof Error ? e.message : "获取失败"}`; }
        };
        setResult((await Promise.all([one("我", p.userReal), one("角色", p.charReal)])).join("\n"));
    };
    return (
        <div className="menu-item" style={{ flexDirection: "column", alignItems: "stretch", gap: 10 }}>
            <button type="button" style={{ ...line, border: 0, background: "none", padding: 0, color: "inherit" }} aria-expanded={open} onClick={() => setOpen(!open)}>
                <span className="menu-label">地点与天气</span>
                <span className="menu-desc">{p.enabled ? "已开启" : "未开启"} {open ? "▴" : "▾"}</span>
            </button>
            {open && <label style={line}>
                <span className="menu-label">地点感知</span>
                <input type="checkbox" checked={p.enabled} onChange={e => save({ enabled: e.target.checked })} />
            </label>}
            {open && p.enabled && (<>
                <span className="menu-label">我的设定</span>
                {field("userReal", "我的真实地点", "建议拼音或英文，如 yichang")}
                {field("userVirtual", "我的虚拟地点", "不填就用真实地点名")}
                <span className="menu-label">角色设定</span>
                {field("charReal", "角色真实地点", "建议拼音或英文，如 wuhan")}
                {field("charVirtual", "角色虚拟地点", "不填就用真实地点名")}
                <label style={line}>
                    <span className="menu-desc">不计时差（天气照常按真实地点）</span>
                    <input type="checkbox" checked={p.noTimeDiff} onChange={e => save({ noTimeDiff: e.target.checked })} />
                </label>
                <label style={{ width: "100%" }}>
                    <span className="menu-desc">天气接口（所有聊天通用）</span>
                    <select style={input} value={source.provider} onChange={e => saveSource({ provider: e.target.value as WeatherSource["provider"] })}>
                        <option value="open-meteo">Open-Meteo（不用 key，免费接口限非商业使用）</option>
                        <option value="wttr">wttr.in（不用 key）</option>
                        <option value="openweather">OpenWeather（需要 key）</option>
                    </select>
                </label>
                {source.provider === "openweather" && <input style={input} type="password" aria-label="OpenWeather key" placeholder="OpenWeather key" value={source.key} onChange={e => saveSource({ key: e.target.value })} />}
                <button type="button" style={input} onClick={test}>测试天气获取</button>
                {result && <span className="menu-desc" style={{ whiteSpace: "pre-line" }}>{result}</span>}
            </>)}
        </div>
    );
}
