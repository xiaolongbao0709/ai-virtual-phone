"use client";

import { LockSection } from "./lock-section";
import { useEffect, useState, type CSSProperties } from "react";
import { getAppLock, getBoundSession, type InstalledApp, type LockStatus } from "@/lib/app-lock";
import { ACHIEVEMENTS, claimReward, updateEarned, type Earned } from "@/lib/app-lock-achievements";

type Props = { status: LockStatus; apps: InstalledApp[]; onStatus: (s: LockStatus) => void; onNotice: (msg: string) => void };
const row: CSSProperties = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" };
const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);
const clockTime = (t: number) => new Date(t).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });

function Limits({ status, apps, onStatus, onNotice }: Props) {
    const [pkg, setPkg] = useState("");
    const [minutes, setMinutes] = useState(30);
    const locked = status.endsAt > Date.now();
    const name = (p: string) => apps.find(a => a.pkg === p)?.label ?? p;
    const set = async (target: string, value: number) => {
        try { onStatus(await getAppLock()!.setLimit({ pkg: target, minutes: value })); }
        catch (e) { onNotice(errorText(e)); }
    };
    return (
        <LockSection title={<>每日限时</>}>
            {Object.entries(status.limits ?? {}).map(([p, limit]) => (
                <div key={p} style={{ ...row, justifyContent: "space-between" }}>
                    <span style={{ minWidth: 0, wordBreak: "break-all" }}>{name(p)}<br /><small style={{ opacity: .6 }}>今天 {Math.floor((status.used?.[p] ?? 0) / 60_000)} / {limit} 分钟</small></span>
                    {!locked && <button type="button" className="ui-btn ui-btn-ghost" onClick={() => void set(p, 0)}>取消</button>}
                </div>
            ))}
            {!locked && <div style={row}>
                <select className="ui-select" value={pkg} onChange={e => setPkg(e.target.value)} style={{ maxWidth: "100%" }}>
                    <option value="">选择应用</option>
                    {apps.map(a => <option key={a.pkg} value={a.pkg}>{a.label}</option>)}
                </select>
                <input className="ui-input" type="number" inputMode="numeric" min={1} max={1440} style={{ width: 80 }} value={minutes || ""} onChange={e => setMinutes(Number(e.target.value))} />
                分钟
                <button type="button" className="ui-btn ui-btn-action" disabled={!pkg || minutes < 1} onClick={() => void set(pkg, minutes)}>设置</button>
            </div>}
            <p className="menu-group-desc">用满额度后当天打开会被拦下，零点重置。从设置限时起开始计时。</p>
        </LockSection>
    );
}

function Achievements({ status, onNotice }: Props) {
    const [earned, setEarned] = useState<Earned>({});
    const [busy, setBusy] = useState("");
    useEffect(() => { setEarned(updateEarned(status.history ?? [])); }, [status.history]);
    const claim = async (id: string) => {
        setBusy(id);
        try { setEarned(await claimReward(id, getBoundSession())); }
        catch (e) { onNotice(errorText(e)); }
        finally { setBusy(""); }
    };
    return (
        <LockSection title={<>专注成就（{Object.keys(earned).length}/{ACHIEVEMENTS.length}）</>}>
            {ACHIEVEMENTS.map(a => {
                const got = earned[a.id];
                return (
                    <div key={a.id} style={{ opacity: got ? 1 : .45 }}>
                        <div style={{ ...row, justifyContent: "space-between" }}>
                            <span>{got ? "★" : "☆"} {a.title}<br /><small style={{ opacity: .7 }}>{a.desc}</small></span>
                            {got && !got.note && <button type="button" className="ui-btn ui-btn-action" disabled={!!busy} onClick={() => void claim(a.id)}>{busy === a.id ? "TA 在写…" : "领奖励"}</button>}
                        </div>
                        {got?.note && <p style={{ marginTop: 6, padding: "10px 14px", borderRadius: 16, background: "rgba(240,166,184,.18)", whiteSpace: "pre-wrap" }}>{got.from}：{got.note}</p>}
                    </div>
                );
            })}
        </LockSection>
    );
}

export function AppLockMore({ tab, ...props }: Props & { tab: "list" | "log" }) {
    if ((props.status.version ?? 1) < 4) return <p className="menu-group-desc">番茄钟、每日限时、白名单和成就需要重新打包安装 APK。</p>;
    return tab === "list" ? <Limits {...props} /> : <Achievements {...props} />;
}
