"use client";
// 天气接口设置：工具箱里的“天气查询”用；和聊天设置存在同一处
import { useState } from "react";
import { Input, Select } from "@/components/ui/form";
import { loadWeatherSource, lookupWeather, saveWeatherSource, WEATHER_PROVIDERS, type WeatherProvider, type WeatherSource } from "@/lib/weather";

export function WeatherSourceFields({ legacyKey }: { legacyKey?: string }) {
    const [source, setSource] = useState<WeatherSource>(() => {
        const saved = loadWeatherSource();
        // 以前填在工具里的 WeatherAPI key 带过来
        if (legacyKey && saved.keys.weatherapi === undefined) {
            saved.keys = { ...saved.keys, weatherapi: legacyKey };
            saveWeatherSource(saved);
        }
        return saved;
    });
    const [result, setResult] = useState("");
    const save = (patch: Partial<WeatherSource>) => { const next = { ...source, ...patch }; setSource(next); saveWeatherSource(next); setResult(""); };

    return (
        <>
            <label className="menu-desc flex flex-col gap-1">
                优先使用的接口
                <Select value={source.provider} onChange={e => save({ provider: e.target.value as WeatherProvider })}>
                    {WEATHER_PROVIDERS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </Select>
            </label>
            <span className="menu-desc">优先接口失败时，自动换免 key 的和已填 key 的接口。</span>
            {WEATHER_PROVIDERS.filter(p => p.needsKey).map(p => (
                <label key={p.id} className="menu-desc flex flex-col gap-1">
                    {p.name.replace(/（.*/, "")} key
                    <Input type="password" autoComplete="off" value={source.keys[p.id] || ""} placeholder="不用可以留空"
                        onChange={e => save({ keys: { ...source.keys, [p.id]: e.target.value } })} />
                </label>
            ))}
            <label className="menu-desc flex flex-col gap-1">
                和风天气 API Host
                <Input autoCapitalize="off" spellCheck={false} value={source.qweatherHost} placeholder="控制台设置页里的 xxx.qweatherapi.com"
                    onChange={e => save({ qweatherHost: e.target.value })} />
            </label>
            <button type="button" className="ui-btn ui-btn-outline" onClick={async () => {
                setResult("获取中…");
                try { const w = await lookupWeather("北京", source); setResult(`北京：${w.detail}（来自 ${w.source}）`); }
                catch (err) { setResult(err instanceof Error ? err.message : "获取失败"); }
            }}>测试（北京）</button>
            {result && <span className="menu-desc" role="status">{result}</span>}
        </>
    );
}
