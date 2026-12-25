"use client";
// 异地信息条：TA 那边的时间和天气
import { useEffect, useState } from "react";
import { fetchWeather, loadPlaces } from "@/lib/chat-places";

export function ChatPlacesBar({ sessionId }: { sessionId: string }) {
    const [text, setText] = useState("");
    const p = loadPlaces(sessionId);
    const { noTimeDiff } = p;
    const enabled = p.enabled && p.showBar;
    const real = p.charReal.trim();
    const place = p.charVirtual.trim() || real;
    useEffect(() => {
        let alive = true;
        const update = async () => {
            if (!enabled || !place) return setText("");
            const now = real ? await fetchWeather(real).catch(() => null) : null;
            const time = new Intl.DateTimeFormat("zh-CN", { timeZone: noTimeDiff ? undefined : now?.timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
            // 没拿到时区时不显示时间，免得显示成本地时间
            if (alive) setText([place, now || noTimeDiff ? time : "", now?.text].filter(Boolean).join("  "));
        };
        void update();
        const timer = window.setInterval(update, 30_000);
        return () => { alive = false; clearInterval(timer); };
    }, [enabled, noTimeDiff, real, place]);
    return text ? <div className="chat-places-bar" style={{ textAlign: "center", fontSize: 11, opacity: .6, padding: "0 12px 4px" }}>{text}</div> : null;
}
