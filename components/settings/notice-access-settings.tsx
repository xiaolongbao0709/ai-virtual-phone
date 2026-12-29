"use client";
import { useEffect, useState } from "react";
import { getNotice, noticeSessions, setNoticeSessions } from "@/lib/notice-access";
import { getAppLock, lockPartners, type InstalledApp } from "@/lib/app-lock";

export function NoticeAccessSettings({ onNotice }: { onNotice: (msg: string) => void }) {
    const notice = getNotice();
    const [enabled, setEnabled] = useState(false);
    const [packages, setPackages] = useState<string[]>([]);
    const [apps, setApps] = useState<InstalledApp[]>([]);
    const [sessions, setSessions] = useState<string[]>(noticeSessions);

    useEffect(() => {
        if (!notice) return;
        const refresh = () => void notice.status().then(s => { setEnabled(s.enabled); setPackages(s.packages); }).catch(() => {});
        refresh();
        document.addEventListener("visibilitychange", refresh);
        void getAppLock()?.listApps().then(r => setApps(r.apps)).catch(() => onNotice("读取应用列表失败"));
        return () => document.removeEventListener("visibilitychange", refresh);
    }, [notice, onNotice]);

    if (!notice) return null;

    const flip = (list: string[], value: string) => list.includes(value) ? list.filter(v => v !== value) : [...list, value];
    const toggleApp = async (pkg: string) => {
        const next = flip(packages, pkg);
        try { await notice.setPackages({ packages: next }); setPackages(next); }
        catch { onNotice("保存失败"); }
    };
    const toggleSession = (id: string) => {
        const next = flip(sessions, id);
        setNoticeSessions(next);
        setSessions(next);
    };

    return (
        <div className="page-menu lock-compact">
            <p className="menu-group-desc">读通知：勾选的角色回复时能看到勾选应用最近 24 小时的通知，内容会发给模型接口。验证码、余额类通知和银行支付应用不记录。</p>
            {!enabled && <button type="button" className="ui-btn ui-btn-action" onClick={() => void notice.openSettings()}>开启「Float 读通知」权限</button>}
            <p className="menu-group-desc">谁可以看</p>
            {lockPartners().map(p => (
                <label key={p.sessionId} className="menu-item">
                    <span className="menu-label">{p.character.name}</span>
                    <input type="checkbox" checked={sessions.includes(p.sessionId)} onChange={() => toggleSession(p.sessionId)} />
                </label>
            ))}
            <details>
                <summary className="menu-group-desc">看哪些应用（已选 {packages.length} 个）</summary>
                {apps.map(a => (
                    <label key={a.pkg} className="menu-item">
                        <span className="menu-label">{a.label}</span>
                        <input type="checkbox" checked={packages.includes(a.pkg)} onChange={() => void toggleApp(a.pkg)} />
                    </label>
                ))}
            </details>
        </div>
    );
}
