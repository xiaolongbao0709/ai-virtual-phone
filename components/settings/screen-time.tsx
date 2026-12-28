"use client";

import { useCallback, useEffect, useState } from "react";
import { getDevice, type ScreenTime } from "@/lib/device";
import type { InstalledApp } from "@/lib/app-lock";
import { LockSection } from "./lock-section";

const duration = (ms: number) => { const m = Math.round(ms / 60_000); return m < 60 ? `${m} 分钟` : `${Math.floor(m / 60)} 小时 ${m % 60} 分`; };

export function ScreenTimeCard({ apps }: { apps: InstalledApp[] }) {
    const [data, setData] = useState<ScreenTime | null>(null);
    const [error, setError] = useState("");
    const load = useCallback(async () => {
        try { setData(await getDevice()?.screenTime?.() ?? null); setError(""); }
        catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    }, []);
    useEffect(() => {
        void load();
        // 从系统授权页返回时重新读
        document.addEventListener("visibilitychange", load);
        return () => document.removeEventListener("visibilitychange", load);
    }, [load]);
    const list = [...(data?.apps ?? [])].sort((a, b) => b.ms - a.ms);

    return (
        <LockSection title="今天的屏幕使用">
            {error ? <p>{error}</p>
                : !data ? <p className="menu-group-desc">需要按更新说明重新打包 APK。</p>
                : !data.granted ? <button type="button" className="ui-btn ui-btn-action" onClick={() => void getDevice()?.openUsageAccess()}>去开启“使用情况访问权限”</button>
                : <>
                    <p>共 {duration(list.reduce((sum, a) => sum + a.ms, 0))}</p>
                    {list.slice(0, 8).map(a => (
                        <div key={a.pkg} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13 }}>
                            <span style={{ minWidth: 0, wordBreak: "break-all" }}>{apps.find(x => x.pkg === a.pkg)?.label ?? a.pkg}</span>
                            <span style={{ flex: "none" }}>{duration(a.ms)}</span>
                        </div>
                    ))}
                </>}
        </LockSection>
    );
}
