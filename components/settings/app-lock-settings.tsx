"use client";

import { LockSection } from "./lock-section";
import { ScreenTimeCard } from "./screen-time";
import { useCallback, useEffect, useState } from "react";
import {
    finishLock, getAppLock, lockNotice, getBoundSession, getLockRecord, lockPartners, partnerLines, partnerLook, pleadWithPartner,
    setBoundSession, setLockRecord, type InstalledApp, type LockStatus,
} from "@/lib/app-lock";
import { markReleased } from "@/lib/lock-directive";
import { AppLockExtras } from "./app-lock-extras";
import { AppLockMore } from "./app-lock-more";
import { AppLockCheck } from "./app-lock-check";
import { AppLockPresets, AppLockReport } from "./app-lock-quick";

const PACKAGE_NAME = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;

export function AppLockSettings({ onNotice }: { onNotice: (msg: string) => void }) {
    const lock = getAppLock();
    const [status, setStatus] = useState<LockStatus | null>(null);
    const [apps, setApps] = useState<InstalledApp[]>([]);
    const [picking, setPicking] = useState(false);
    const [search, setSearch] = useState("");
    const [input, setInput] = useState("");
    const [minutes, setMinutes] = useState(25);
    const [tab, setTab] = useState<"start" | "list" | "log" | "setup">("start");
    const [cycle, setCycle] = useState<{ rest?: number; rounds?: number }>({});
    const [confirmStop, setConfirmStop] = useState(false);
    const [now, setNow] = useState(Date.now);
    const [partners] = useState(lockPartners);
    const [bound, setBound] = useState(getBoundSession);
    const [task, setTask] = useState("");
    const [reason, setReason] = useState("");
    const [answer, setAnswer] = useState("");
    const [busy, setBusy] = useState("");

    const run = useCallback(async (task: () => Promise<unknown>) => {
        try { await task(); } catch (e) { onNotice(e instanceof Error ? e.message : String(e)); }
    }, [onNotice]);

    useEffect(() => {
        if (!lock) return;
        const refresh = () => void run(async () => setStatus(await lock.status()));
        refresh();
        void run(async () => setApps((await lock.listApps()).apps.sort((a, b) => a.label.localeCompare(b.label, "zh-CN"))));
        // 从系统设置返回时刷新权限状态
        document.addEventListener("visibilitychange", refresh);
        const tick = window.setInterval(() => setNow(Date.now()), 1000);
        const poll = window.setInterval(refresh, 10000);
        return () => { document.removeEventListener("visibilitychange", refresh); window.clearInterval(tick); window.clearInterval(poll); };
    }, [lock, run]);

    if (!lock) return <div className="page-menu"><p className="menu-group-desc">这个安装包还没有锁机功能。请按更新说明修改 Build APK 工作流，重新打包并安装。</p></div>;
    if (!status) return <div className="page-menu"><p className="menu-group-desc">读取中…</p></div>;

    const left = Math.max(0, status.endsAt - now);
    const locked = left > 0;
    const clock = `${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, "0")}`;
    const save = (packages: string[]) => run(async () => setStatus(await lock.setPackages({ packages })));
    const toggle = (pkg: string) => save(status.packages.includes(pkg) ? status.packages.filter(p => p !== pkg) : [...status.packages, pkg]);
    const add = () => {
        const pkg = input.trim();
        if (!PACKAGE_NAME.test(pkg)) { onNotice("包名格式不对，例如 com.ss.android.ugc.aweme"); return; }
        if (!status.packages.includes(pkg)) void save([...status.packages, pkg]);
        setInput("");
    };
    const keyword = search.trim().toLowerCase();
    const row = { display: "flex", alignItems: "center", gap: 8 } as const;
    const partner = partners.find(p => p.sessionId === bound);
    // 定时锁没有网页记录，用定时里绑定的角色补一份
    const stored = locked ? getLockRecord() : null;
    const record = stored ?? (locked && status.source === "schedule" && status.schedule?.sessionId
        ? { sessionId: status.schedule.sessionId, minutes: (status.schedule.end - status.schedule.start + 1440) % 1440, endsAt: status.endsAt }
        : null);
    const supportsPartner = (status.version ?? 1) >= 2;
    // 番茄钟就是多轮锁定：轮数填 1 是锁一次
    const supportsRounds = (status.version ?? 1) >= 4;
    const rest = cycle.rest ?? status.pomodoro?.rest ?? 5;
    const rounds = cycle.rounds ?? 1;
    const cycling = (status.pomodoro?.end ?? 0) > now;

    const choose = (sessionId: string) => { setBound(sessionId); setBoundSession(sessionId); };
    const start = (preset?: { minutes: number; sessionId: string; task: string }) => run(async () => {
        const { minutes: length, sessionId, task: goal } = preset ?? { minutes, sessionId: bound, task };
        const supervisor = partners.find(p => p.sessionId === sessionId);
        const repeat = !preset && supportsRounds && rounds > 1;
        if (repeat && (length > 120 || rest < 1 || rest > 60 || rounds > 8)) { onNotice("多轮时：每轮最多 120 分钟，休息 1–60 分钟，最多 8 轮"); return; }
        if (preset) { setMinutes(length); choose(supervisor ? sessionId : ""); setTask(goal); }
        setConfirmStop(false);
        setAnswer("");
        try {
            setBusy(supervisor ? `${supervisor.character.name}正在想要说什么…` : "正在开启…");
            const look = await partnerLook(sessionId);
            if (supervisor) {
                try { look.lines = await partnerLines(sessionId, length, goal.trim()); }
                catch (e) { onNotice(`台词没写成，先用默认的：${e instanceof Error ? e.message : e}`); }
            }
            const next = repeat ? await lock.startPomodoro({ focus: length, rest, rounds, ...look }) : await lock.start({ minutes: length, ...look });
            // 上一次还没来得及回应的记录直接覆盖；多轮结束不单独回应
            setLockRecord(supervisor && !repeat ? { sessionId, minutes: length, endsAt: next.endsAt } : null);
            if (supervisor) lockNotice(sessionId, `🔒 手机应用已锁定 ${length} 分钟${repeat ? `，共 ${rounds} 轮` : ""}，由 ${supervisor.character.name} 监督${goal.trim() ? `（${goal.trim()}）` : ""}`);
            setStatus(next);
            onNotice("开始锁定");
        } finally { setBusy(""); }
    });
    const release = () => run(async () => {
        const attempts = status.attempts ?? 0;
        setStatus(await lock.stop());
        setConfirmStop(false);
        markReleased();
        if (record) setLockRecord(record);
        await finishLock(false, attempts);
    });
    const plead = () => run(async () => {
        if (!record || !reason.trim()) return;
        try {
            setBusy("等 TA 回话…");
            const attempts = (await lock.status()).attempts ?? 0;
            const result = await pleadWithPartner(record, reason.trim(), attempts);
            setAnswer(result.reply);
            setReason("");
            if (result.agreed) { setStatus(await lock.stop()); setLockRecord(record); await finishLock(false, attempts); }
        } finally { setBusy(""); }
    });

    return (
        <div className="page-menu lock-compact" style={{ paddingBottom: 32 }}>
            <div role="tablist" style={{ display: "flex", gap: 8 }}>
                {([["start", "专注"], ["list", "名单"], ["log", "记录"], ["setup", "设置"]] as const).map(([id, label]) => (
                    <button key={id} type="button" role="tab" aria-selected={tab === id} className={`ui-btn ${tab === id ? "ui-btn-action" : "ui-btn-ghost"}`} style={{ flex: 1, paddingLeft: 0, paddingRight: 0 }} onClick={() => setTab(id)}>{label}</button>
                ))}
            </div>
            <LockSection title="权限">
                <p>无障碍权限：<strong>{status.enabled ? "已开启" : "未开启"}</strong></p>
                {!status.enabled && <>
                    <p className="menu-group-desc">到无障碍设置里开启「Float 应用锁机」。如果提示“受限制的设置”，先打开应用详情，点右上角菜单选“允许受限制的设置”，再回来开启。</p>
                    <div style={{ ...row, flexWrap: "wrap" }}>
                        <button type="button" className="ui-btn ui-btn-action" onClick={() => void run(() => lock.openAccessibility())}>去开启</button>
                        <button type="button" className="ui-btn ui-btn-ghost" onClick={() => void run(() => lock.openAppDetails())}>应用详情</button>
                    </div>
                </>}
            </LockSection>

            {tab === "start" && <>
            <LockSection><div style={{ textAlign: "center" }}>
                {partner?.character.avatar && <img src={partner.character.avatar} alt="" style={{ width: 56, height: 56, borderRadius: "50%", objectFit: "cover", margin: "0 auto 6px" }} />}
                <p style={{ fontWeight: 600 }}>{partner ? `${partner.character.name}${locked ? "正在看着你" : "陪你专注"}` : locked ? "专注锁定中" : "自己锁自己"}</p>
                <p role="timer" style={{ fontSize: 36, fontWeight: 200, fontVariantNumeric: "tabular-nums" }}>{locked ? clock : `${minutes || 0}:00`}</p>
                {locked && <p style={{ opacity: .65, fontSize: 12 }}>已拦住 {status.attempts ?? 0} 次</p>}
                {answer && <p style={{ marginTop: 12, padding: "12px 16px", borderRadius: 18, background: "var(--c-input)", whiteSpace: "pre-wrap", textAlign: "left" }}>{answer}</p>}
                {busy && <p style={{ marginTop: 8, fontSize: 12 }}>{busy}</p>}
            </div></LockSection>

            {locked ? (
                <LockSection>
                    {record && <>
                        <textarea className="ui-textarea" style={{ width: "100%" }} rows={2} value={reason} onChange={e => setReason(e.target.value)} placeholder="向 TA 求情：为什么要提前解锁？" />
                        <button type="button" className="ui-btn ui-btn-action" style={{ margin: "8px 0" }} disabled={!!busy || !reason.trim()} onClick={() => void plead()}>求情</button>
                    </>}
                    <div>
                        <button type="button" className="ui-btn ui-btn-ghost" onClick={() => confirmStop ? void release() : setConfirmStop(true)}>{confirmStop ? "再点一次确认解除" : record ? "紧急解除（不经过 TA）" : "提前解除"}</button>
                    </div>
                </LockSection>
            ) : cycling ? (
                <LockSection title={<>番茄钟休息中，应用可以用了</>}>
                    <button type="button" className="ui-btn ui-btn-ghost" onClick={() => void run(async () => setStatus(await lock.stop()))}>结束番茄钟</button>
                </LockSection>
            ) : (
                <LockSection title={<>谁来监督</>}>
                    {!supportsPartner && <p className="menu-group-desc">当前安装包是旧版，重新打包安装后才能显示角色和新锁屏。</p>}
                    <div style={{ display: "flex", gap: 12, overflowX: "auto", padding: "10px 0" }}>
                        {[{ sessionId: "", name: "不绑定", avatar: null as string | null }, ...partners.map(p => ({ sessionId: p.sessionId, name: p.character.name, avatar: p.character.avatar }))].map(p => (
                            <button key={p.sessionId} type="button" aria-pressed={bound === p.sessionId} onClick={() => choose(p.sessionId)} style={{ flex: "0 0 50px", textAlign: "center", opacity: bound === p.sessionId ? 1 : .5 }}>
                                <span style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, margin: "0 auto", borderRadius: "50%", overflow: "hidden", border: `2px solid ${bound === p.sessionId ? "var(--c-text-title)" : "transparent"}`, background: "rgba(128,128,128,.2)" }}>
                                    {p.avatar ? <img src={p.avatar} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : p.name.slice(0, 1)}
                                </span>
                                <span style={{ display: "block", fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</span>
                            </button>
                        ))}
                    </div>
                    {partner && <input className="ui-input" style={{ width: "100%", marginBottom: 10 }} value={task} onChange={e => setTask(e.target.value)} placeholder="这段时间要做什么？（可不填）" />}
                    <div style={{ ...row, flexWrap: "wrap" }}>
                        {[15, 25, 45, 60, 120].map(m => (
                            <button key={m} type="button" aria-pressed={m === minutes} className={`ui-btn ${m === minutes ? "ui-btn-action" : "ui-btn-ghost"}`} onClick={() => setMinutes(m)}>{m} 分</button>
                        ))}
                    </div>
                    <label style={{ ...row, margin: "10px 0" }}>自定义分钟
                        <input className="ui-input" type="number" inputMode="numeric" min={1} max={720} style={{ width: 90 }} value={minutes || ""} onChange={e => setMinutes(Number(e.target.value))} />
                    </label>
                    {supportsRounds && <div style={{ ...row, flexWrap: "wrap", marginBottom: 10 }}>
                        <label style={row}>轮数
                            <input className="ui-input" type="number" inputMode="numeric" min={1} max={8} style={{ width: 70 }} value={rounds || ""} onChange={e => setCycle({ ...cycle, rounds: Number(e.target.value) })} />
                        </label>
                        {rounds > 1 && <label style={row}>休息分钟
                            <input className="ui-input" type="number" inputMode="numeric" min={1} max={60} style={{ width: 70 }} value={rest || ""} onChange={e => setCycle({ ...cycle, rest: Number(e.target.value) })} />
                        </label>}
                    </div>}
                    <div style={row}>
                        <button type="button" className="ui-btn ui-btn-action" style={{ flex: 1 }} disabled={!!busy} onClick={() => void start()}>开始锁定</button>
                        {supportsPartner && <button type="button" className="ui-btn ui-btn-ghost" disabled={!!busy} onClick={() => void run(async () => lock.preview(await partnerLook(bound)))}>预览锁屏</button>}
                    </div>
                </LockSection>
            )}

            {!locked && !cycling && <AppLockPresets current={{ minutes, sessionId: bound, task: task.trim() }} disabled={!!busy} onStart={preset => void start(preset)} />}
            </>}

            {tab === "list" && <>
            <LockSection title={<>{status.mode === "white" ? "白名单：锁定时只能用这些" : "锁定名单"}（{status.packages.length}）</>}>
                {!locked && (status.version ?? 1) >= 4 && <div style={{ ...row, margin: "8px 0" }}>
                    {[["black", "锁名单里的"], ["white", "只留名单里的"]].map(([mode, label]) => (
                        <button key={mode} type="button" aria-pressed={(status.mode ?? "black") === mode} className={`ui-btn ${(status.mode ?? "black") === mode ? "ui-btn-action" : "ui-btn-ghost"}`} onClick={() => void run(async () => setStatus(await lock.setMode({ mode })))}>{label}</button>
                    ))}
                </div>}
                {status.packages.map(pkg => (
                    <div key={pkg} style={{ ...row, padding: "6px 0" }}>
                        <span style={{ flex: 1, minWidth: 0, wordBreak: "break-all" }}>{apps.find(a => a.pkg === pkg)?.label ?? pkg}<br /><small style={{ opacity: .6 }}>{pkg}</small></span>
                        {!locked && <button type="button" className="ui-btn ui-btn-ghost" onClick={() => void toggle(pkg)}>移除</button>}
                    </div>
                ))}
                {!locked && <>
                    <div style={{ ...row, margin: "8px 0" }}>
                        <input className="ui-input" style={{ flex: 1, minWidth: 0 }} value={input} onChange={e => setInput(e.target.value)} placeholder="输入包名" autoCapitalize="none" autoCorrect="off" />
                        <button type="button" className="ui-btn ui-btn-action" onClick={add}>添加</button>
                    </div>
                    <button type="button" className="ui-btn ui-btn-ghost" onClick={() => setPicking(!picking)}>{picking ? "收起应用列表" : "从已安装应用里选"}</button>
                </>}
                {!locked && picking && <>
                    <input className="ui-input" style={{ width: "100%", margin: "8px 0" }} value={search} onChange={e => setSearch(e.target.value)} placeholder="搜索应用名或包名" />
                    {apps.filter(a => !keyword || a.label.toLowerCase().includes(keyword) || a.pkg.toLowerCase().includes(keyword)).map(a => (
                        <label key={a.pkg} style={{ ...row, padding: "6px 0" }}>
                            <input type="checkbox" checked={status.packages.includes(a.pkg)} onChange={() => void toggle(a.pkg)} />
                            <span style={{ minWidth: 0, wordBreak: "break-all" }}>{a.label}<br /><small style={{ opacity: .6 }}>{a.pkg}</small></span>
                        </label>
                    ))}
                </>}
            </LockSection>

            <AppLockMore tab="list" status={status} apps={apps} onStatus={setStatus} onNotice={onNotice} />
            <AppLockExtras tab="list" status={status} onStatus={setStatus} onNotice={onNotice} />
            </>}

            {tab === "log" && <>
            <ScreenTimeCard apps={apps} />
            <AppLockReport history={status.history ?? []} sessionId={bound} onNotice={onNotice} />
            <AppLockExtras tab="log" status={status} onStatus={setStatus} onNotice={onNotice} />
            <AppLockMore tab="log" status={status} apps={apps} onStatus={setStatus} onNotice={onNotice} />
            </>}

            {tab === "setup" && <>
            <AppLockExtras tab="setup" status={status} onStatus={setStatus} onNotice={onNotice} />
            <AppLockCheck status={status} apps={apps} onStatus={setStatus} onNotice={onNotice} />
            </>}

            <p className="menu-group-desc">桌面、电话、系统设置和本应用不会被锁。关闭无障碍权限即可立刻解除。部分手机需要给本应用开启自启动、关闭省电限制，否则后台会被系统关掉。</p>
        </div>
    );
}
