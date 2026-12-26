"use client";

import { useCallback, useEffect, useState } from "react";
import { getAppLock, type InstalledApp, type LockStatus } from "@/lib/app-lock";

const PACKAGE_NAME = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;

export function AppLockSettings({ onNotice }: { onNotice: (msg: string) => void }) {
    const lock = getAppLock();
    const [status, setStatus] = useState<LockStatus | null>(null);
    const [apps, setApps] = useState<InstalledApp[]>([]);
    const [picking, setPicking] = useState(false);
    const [search, setSearch] = useState("");
    const [input, setInput] = useState("");
    const [minutes, setMinutes] = useState(25);
    const [confirmStop, setConfirmStop] = useState(false);
    const [now, setNow] = useState(Date.now);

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
        return () => { document.removeEventListener("visibilitychange", refresh); window.clearInterval(tick); };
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

    return (
        <div className="page-menu" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <section>
                <p>无障碍权限：<strong>{status.enabled ? "已开启" : "未开启"}</strong></p>
                {!status.enabled && <>
                    <p className="menu-group-desc">到无障碍设置里开启「Float 应用锁机」。如果提示“受限制的设置”，先打开应用详情，点右上角菜单选“允许受限制的设置”，再回来开启。</p>
                    <div style={{ ...row, flexWrap: "wrap" }}>
                        <button type="button" className="ui-btn ui-btn-action" onClick={() => void run(() => lock.openAccessibility())}>去开启</button>
                        <button type="button" className="ui-btn ui-btn-ghost" onClick={() => void run(() => lock.openAppDetails())}>应用详情</button>
                    </div>
                </>}
            </section>

            <section>
                {locked ? <>
                    <p role="timer">锁定中，还剩 <strong>{clock}</strong></p>
                    <button type="button" className="ui-btn ui-btn-ghost" onClick={() => {
                        if (!confirmStop) { setConfirmStop(true); return; }
                        setConfirmStop(false);
                        void run(async () => setStatus(await lock.stop()));
                    }}>{confirmStop ? "再点一次确认解除" : "提前解除"}</button>
                </> : <>
                    <div style={{ ...row, flexWrap: "wrap" }}>
                        {[15, 25, 45, 60, 120].map(m => (
                            <button key={m} type="button" aria-pressed={m === minutes} className={`ui-btn ${m === minutes ? "ui-btn-action" : "ui-btn-ghost"}`} onClick={() => setMinutes(m)}>{m} 分</button>
                        ))}
                    </div>
                    <label style={{ ...row, margin: "10px 0" }}>自定义分钟
                        <input className="ui-input" type="number" inputMode="numeric" min={1} max={720} style={{ width: 90 }} value={minutes || ""} onChange={e => setMinutes(Number(e.target.value))} />
                    </label>
                    <button type="button" className="ui-btn ui-btn-action" onClick={() => void run(async () => { setConfirmStop(false); setStatus(await lock.start({ minutes })); onNotice("开始锁定"); })}>开始锁定</button>
                </>}
            </section>

            <section>
                <p>锁定名单（{status.packages.length}）</p>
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
            </section>

            <p className="menu-group-desc">桌面、电话、系统设置和本应用不会被锁。关闭无障碍权限即可立刻解除。部分手机需要给本应用开启自启动、关闭省电限制，否则后台会被系统关掉。</p>
        </div>
    );
}
