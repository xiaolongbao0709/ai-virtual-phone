"use client";

import { useCallback, useEffect, useState } from "react";
import { lockPartners } from "@/lib/app-lock";
import { getDevice, type PetStatus } from "@/lib/device";
import { bindSession, boundSession, putPetOnDesktop } from "@/lib/pet-desktop";

/** 选角色，以及（APK 里）把桌宠放到手机桌面 */
export function PetBinding({ onBound }: { onBound: (name: string) => void }) {
    const [partners] = useState(lockPartners);
    const [bound, setBound] = useState(boundSession);
    const [status, setStatus] = useState<PetStatus | null>(null);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState("");
    const refresh = useCallback(async () => {
        try { setStatus(await getDevice()?.petStatus?.() ?? null); }
        catch (e) { setMessage(e instanceof Error ? e.message : "请重新打包安装 APK"); }
    }, []);
    useEffect(() => {
        void refresh();
        // 从系统授权页回来时刷新
        document.addEventListener("visibilitychange", refresh);
        return () => document.removeEventListener("visibilitychange", refresh);
    }, [refresh]);

    const run = async (job: () => Promise<string | void>) => {
        setBusy(true);
        setMessage("");
        try { setMessage(await job() || ""); }
        catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
        // 服务启动要一点时间
        finally { setBusy(false); window.setTimeout(() => void refresh(), 500); }
    };
    const button = { padding: "6px 10px", borderRadius: 10, border: "1px solid rgba(128,128,128,.3)" } as const;

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <select className="ui-select" aria-label="绑定角色" value={bound} onChange={e => {
                setBound(e.target.value);
                bindSession(e.target.value);
                onBound(partners.find(p => p.sessionId === e.target.value)?.character.name ?? "");
            }}>
                <option value="">绑定角色…</option>
                {partners.map(p => <option key={p.sessionId} value={p.sessionId}>{p.character.name}</option>)}
            </select>
            {/* 没有桌面按钮时说清楚原因，免得以为功能不存在 */}
            {!getDevice() && <span>{(window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()
                ? "这个安装包里没有桌面桌宠，请更新打包工作流后重新打包安装"
                : "放到手机桌面需要用安装的 APK 打开"}</span>}
            {status?.supported && (!status.permitted
                ? <button type="button" style={button} onClick={() => void run(async () => getDevice()!.openOverlaySettings())}>开启悬浮窗权限</button>
                : <button type="button" style={button} disabled={busy || !bound} onClick={() => void run(putPetOnDesktop)}>
                    {busy ? "TA 正在过来…" : status.running ? "换成现在选的角色" : "放到手机桌面"}
                </button>)}
            {status?.running && <button type="button" style={button} onClick={() => void run(async () => getDevice()!.stopPet())}>收回来</button>}
            {message && <span role="status">{message}</span>}
        </div>
    );
}
