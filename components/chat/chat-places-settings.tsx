"use client";
import { useState, type CSSProperties, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Toggle } from "@/components/ui/form";
import { fetchWeather, loadPlaces, loadWeatherSource, savePlaces, saveWeatherSource, type ChatPlaces, type WeatherSource } from "@/lib/chat-places";
import { WEATHER_PROVIDERS } from "@/lib/weather";

// 和聊天设置其他行同一套结构：左边文字，右边控件
const field: CSSProperties = { flex: 1, minWidth: 0, border: 0, outline: "none", background: "transparent", color: "inherit", textAlign: "right", fontSize: "calc(16px * var(--app-text-scale, 1))" };

function Row({ label, desc, children }: { label: string; desc?: string; children?: ReactNode }) {
    return (
        <div className="menu-item">
            <div className="menu-label-group"><span className="menu-label">{label}</span>{desc && <span className="menu-desc">{desc}</span>}</div>
            {children}
        </div>
    );
}

export function ChatPlacesSettings({ sessionId, icon }: { sessionId: string; icon?: ReactNode }) {
    const [p, setP] = useState(() => loadPlaces(sessionId));
    const [result, setResult] = useState("");
    const [open, setOpen] = useState(false);
    const [source, setSource] = useState(loadWeatherSource);
    const saveSource = (patch: Partial<WeatherSource>) => { const next = { ...source, ...patch }; setSource(next); saveWeatherSource(next); setResult(""); };
    const save = (patch: Partial<ChatPlaces>) => { const next = { ...p, ...patch }; setP(next); savePlaces(sessionId, next); };
    const place = (name: "userVirtual" | "userReal" | "charVirtual" | "charReal", label: string, hint: string) => (
        <label className="menu-item">
            <span className="menu-label shrink-0">{label}</span>
            <input style={field} value={p[name]} placeholder={hint} onChange={e => save({ [name]: e.target.value })} />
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
    return (<>
        <button type="button" className="menu-item" aria-expanded={open} onClick={() => setOpen(!open)}>
            {icon}
            <div className="menu-label-group"><span className="menu-label">地点与天气</span></div>
            <div className="menu-right"><span className="menu-desc mr-1">{p.enabled ? "已开启" : "未开启"}</span><ChevronRight size={16} style={{ transform: open ? "rotate(90deg)" : undefined }} /></div>
        </button>
        {open && <Row label="地点感知"><div className="menu-right"><Toggle checked={p.enabled} onChange={c => save({ enabled: c })} /></div></Row>}
        {open && p.enabled && (<>
            <Row label="异地信息条" desc="在聊天顶栏显示 TA 那边的时间和天气"><div className="menu-right"><Toggle checked={p.showBar} onChange={c => save({ showBar: c })} /></div></Row>
            <Row label="不计时差" desc="天气照常按真实地点"><div className="menu-right"><Toggle checked={p.noTimeDiff} onChange={c => save({ noTimeDiff: c })} /></div></Row>
            {place("userReal", "我的真实地点", "拼音或英文")}
            {place("userVirtual", "我的虚拟地点", "不填用真实名")}
            {place("charReal", "角色真实地点", "拼音或英文")}
            {place("charVirtual", "角色虚拟地点", "不填用真实名")}
            <Row label="天气接口" desc="所有聊天通用">
                <select className="cs-select" aria-label="天气接口" value={source.provider} onChange={e => saveSource({ provider: e.target.value as WeatherSource["provider"] })}>
                    {WEATHER_PROVIDERS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
            </Row>
            {WEATHER_PROVIDERS.some(x => x.id === source.provider && x.needsKey) && (
                <label className="menu-item">
                    <span className="menu-label shrink-0">接口 key</span>
                    <input style={field} type="password" placeholder="必填" value={source.keys[source.provider] || ""} onChange={e => saveSource({ keys: { ...source.keys, [source.provider]: e.target.value } })} />
                </label>
            )}
            {source.provider === "qweather" && (
                <label className="menu-item">
                    <span className="menu-label shrink-0">API Host</span>
                    <input style={field} autoCapitalize="off" spellCheck={false} placeholder="xxx.qweatherapi.com" value={source.qweatherHost} onChange={e => saveSource({ qweatherHost: e.target.value })} />
                </label>
            )}
            <button type="button" className="menu-item" onClick={test}>
                <div className="menu-label-group">
                    <span className="menu-label">测试天气获取</span>
                    {result && <span className="menu-desc" style={{ whiteSpace: "pre-line" }}>{result}</span>}
                </div>
                <div className="menu-right"><ChevronRight size={16} /></div>
            </button>
        </>)}
    </>);
}
