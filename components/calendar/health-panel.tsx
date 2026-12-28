"use client";

import { useCallback, useEffect, useState } from "react";
import { isNativeApk } from "@/lib/app-lock";
import { getDevice, type Health } from "@/lib/device";

/** 日历里当天的步数、睡眠、心率（只在 APK 里显示，数据只在本机看） */
export function HealthPanel({ date }: { date: string }) {
    const [health, setHealth] = useState<Health | null>(null);
    const [error, setError] = useState("");
    const device = getDevice();
    const run = useCallback(async (request: boolean) => {
        const plugin = getDevice();
        if (!plugin) return;
        try { setHealth(await (request ? plugin.requestHealth() : plugin.health())); setError(""); }
        catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    }, []);
    useEffect(() => { void run(false); }, [run]);

    if (!isNativeApk()) return null;
    const day = health?.days?.find(d => d.date === date);
    const values = [
        day?.steps !== undefined && `步数 ${day.steps}`,
        day?.sleepMinutes !== undefined && `睡眠 ${Math.floor(day.sleepMinutes / 60)} 小时 ${day.sleepMinutes % 60} 分`,
        day?.heartRate !== undefined && `平均心率 ${day.heartRate}`,
    ].filter(Boolean);

    return (
        <div className="calendar-cycle-line" style={{ flexWrap: "wrap" }}>
            <span className="calendar-cycle-line-text">
                {!device ? "健康数据：请按更新说明重新打包 APK"
                    : error ? error
                    : !health ? "健康数据读取中…"
                    : !health.supported ? "健康数据需要 Android 14 或更高版本"
                    : !health.granted ? "健康数据还没授权"
                    : values.length ? values.join(" · ") : "这天没有健康数据（只能看最近 30 天）"}
            </span>
            {device && health?.supported && (
                <button type="button" className="calendar-mini-btn" data-variant="ghost" onClick={() => void run(!health.granted)}>
                    {health.granted ? "刷新" : "授权读取"}
                </button>
            )}
        </div>
    );
}
