"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { getAppLock, getBoundSession, partnerLines, partnerLook, type InstalledApp, type LockStatus } from "@/lib/app-lock";
import { ACHIEVEMENTS, claimReward, updateEarned, type Earned } from "@/lib/app-lock-achievements";

type Props = { status: LockStatus; apps: InstalledApp[]; onStatus: (s: LockStatus) => void; onNotice: (msg: string) => void };
const card: CSSProperties = { padding: 16, borderRadius: 20, border: "1px solid rgba(128,128,128,.22)", background: "rgba(128,128,128,.07)", display: "flex", flexDirection: "column", gap: 10 };
const row: CSSProperties = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" };
const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);
const clockTime = (t: number) => new Date(t).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });

function Pomodoro({ status, onStatus, onNotice }: Props) {
    const saved = status.pomodoro!;
    const [form, setForm] = useState({ focus: saved.focus, rest: saved.rest, rounds: saved.rounds });
    const [busy, setBusy] = useState(false);
    const running = saved.end > Date.now();
    const locked = status.endsAt > Date.now();
    const start = async () => {
        setBusy(true);
        try {
            const sessionId = getBoundSession();
            const look = await partnerLook(sessionId);
            if (sessionId) {
                try { look.lines = await partnerLines(sessionId, form.focus, "番茄钟专注"); }
                catch (e) { onNotice(`台词没写成，先用默认的：${errorText(e)}`); }
            }
            onStatus(await getAppLock()!.startPomodoro({ ...form, ...look }));
        } catch (e) { onNotice(errorText(e)); }
        finally { setBusy(false); }
    };
    const stop = async () => {
        try { onStatus(await getAppLock()!.stop()); }
        catch (e) { onNotice(errorText(e)); }
    };
    return (
        <section style={card}>
            <p>番茄钟</p>
            {running ? <>
                <p>{locked ? "专注中" : "休息中，应用可以用了"} · 全部结束于 {clockTime(saved.end)}</p>
                {!locked && <button type="button" className="ui-btn ui-btn-ghost" onClick={() => void stop()}>结束番茄钟</button>}
            </> : <>
                <div style={row}>
                    {([["focus", "专注", 120], ["rest", "休息", 60], ["rounds", "轮数", 8]] as const).map(([key, label, max]) => (
                        <label key={key} style={row}>{label}
                            <input className="ui-input" type="number" inputMode="numeric" min={1} max={max} style={{ width: 70 }} value={form[key] || ""} onChange={e => setForm({ ...form, [key]: Number(e.target.value) })} />
                        </label>
                    ))}
                </div>
                <button type="button" className="ui-btn ui-btn-action" disabled={busy || locked} onClick={() => void start()}>{busy ? "正在开启…" : "开始番茄钟"}</button>
                <p className="menu-group-desc">使用上面「谁来监督」选的角色。专注时锁定，休息时自动放开。</p>
            </>}
        </section>
    );
}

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
        <section style={card}>
            <p>每日限时</p>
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
        </section>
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
        <section style={card}>
            <p>专注成就（{Object.keys(earned).length}/{ACHIEVEMENTS.length}）</p>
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
        </section>
    );
}

export function AppLockMore(props: Props) {
    if ((props.status.version ?? 1) < 4) return <p className="menu-group-desc">番茄钟、每日限时、白名单和成就需要重新打包安装 APK。</p>;
    return <><Pomodoro {...props} /><Limits {...props} /><Achievements {...props} /></>;
}
