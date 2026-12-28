"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { finishFocus, getFocus, setFocus, subscribeFocus, type Focus } from "@/lib/companion";
import { isKvHydrated } from "@/lib/kv-db";
import { isChatStorageHydrated, loadChatSessions } from "@/lib/chat-storage";
import { loadCharacters } from "@/lib/character-storage";
import { canStartLock, startSupervisedLock } from "@/lib/app-lock";

export function FocusDialog({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
    const [task, setTask] = useState("");
    const [minutes, setMinutes] = useState(25);
    const [canLock, setCanLock] = useState(false);
    const [lockApps, setLockApps] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    useEffect(() => { canStartLock().then(setCanLock).catch(e => console.warn("[Focus]", e)); }, []);
    const start = async () => {
        if (!lockApps) {
            setFocus({ sessionId, task: task.trim(), minutes, startedAt: Date.now(), leaves: 0, awayMs: 0 });
            onClose();
            return;
        }
        setBusy(true);
        setError("");
        try { await startSupervisedLock(sessionId, minutes, task.trim()); onClose(); }
        catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
    };
    return createPortal(
        <div className="modal-overlay" data-ui="modal" onClick={onClose}>
            <div className="modal-dialog" data-ui="modal-dialog" onClick={e => e.stopPropagation()}>
                <div className="modal-header" data-ui="modal-header"><h3 className="modal-title">专注</h3></div>
                <div className="modal-body" data-ui="modal-body" style={{ width: "100%" }}>
                    <input className="ui-textarea" style={{ width: "100%" }} value={task} onChange={e => setTask(e.target.value)} placeholder="要做什么？例如：背单词（可不填）" />
                    <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                        {[15, 25, 45, 60].map(m => (
                            <button key={m} type="button" aria-pressed={m === minutes} className={`ui-btn ${m === minutes ? "ui-btn-action" : "ui-btn-ghost"}`} onClick={() => setMinutes(m)}>{m} 分</button>
                        ))}
                    </div>
                    {canLock && <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12 }}>
                        <input type="checkbox" checked={lockApps} onChange={e => setLockApps(e.target.checked)} />
                        同时锁住手机应用
                    </label>}
                    {error && <p role="alert" style={{ marginTop: 8 }}>{error}</p>}
                </div>
                <div className="modal-footer" data-ui="modal-footer">
                    <button type="button" className="ui-btn ui-btn-ghost" onClick={onClose}>取消</button>
                    <button type="button" className="ui-btn ui-btn-action" disabled={busy} onClick={() => void start()}>{busy ? "正在开启…" : "开始"}</button>
                </div>
            </div>
        </div>,
        document.body,
    );
}

function Timer({ focus }: { focus: Focus }) {
    const [now, setNow] = useState(Date.now);
    const contactId = loadChatSessions().find(s => s.id === focus.sessionId)?.contactId;
    const name = loadCharacters().find(c => c.id === contactId)?.name ?? "TA";
    const left = Math.max(0, focus.startedAt + focus.minutes * 60_000 - now);
    const end = (completed: boolean) => void finishFocus(getFocus() ?? focus, completed).catch(e => console.warn("[Focus]", e));

    useEffect(() => {
        const tick = window.setInterval(() => setNow(Date.now()), 1000);
        const visibility = () => {
            const f = getFocus();
            if (!f) return;
            const endsAt = f.startedAt + f.minutes * 60_000;
            if (document.hidden) { if (Date.now() < endsAt) setFocus({ ...f, hiddenAt: Date.now(), leaves: f.leaves + 1 }); }
            else if (f.hiddenAt) setFocus({ ...f, awayMs: f.awayMs + Math.max(0, Math.min(Date.now(), endsAt) - f.hiddenAt), hiddenAt: undefined });
        };
        document.addEventListener("visibilitychange", visibility);
        visibility();
        return () => { window.clearInterval(tick); document.removeEventListener("visibilitychange", visibility); };
    }, []);
    useEffect(() => {
        if (left === 0 && !document.hidden && isKvHydrated() && isChatStorageHydrated()) end(true);
    }, [now]);

    const clock = `${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, "0")}`;
    return (
        <div role="timer" style={{ position: "fixed", left: "50%", transform: "translateX(-50%)", top: "calc(env(safe-area-inset-top, 0px) + 8px)", zIndex: 9100, display: "flex", alignItems: "center", gap: 10, maxWidth: "calc(100vw - 24px)", padding: "7px 8px 7px 14px", borderRadius: 99, background: "#2b2231", color: "#f8eff3", fontSize: 12, whiteSpace: "nowrap", boxShadow: "0 8px 20px rgba(38,24,44,.35)" }}>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{name}陪你{focus.task || "专注"}</span>
            <strong style={{ fontVariantNumeric: "tabular-nums", color: "#f0a6b8" }}>{clock}</strong>
            {focus.leaves > 0 && <span style={{ opacity: .6 }}>走神 {focus.leaves} 次</span>}
            <button type="button" onClick={() => end(false)} style={{ padding: "4px 10px", borderRadius: 99, background: "rgba(255,255,255,.16)" }}>结束</button>
        </div>
    );
}

export function FocusHost() {
    const focus = useSyncExternalStore(subscribeFocus, getFocus, () => null);
    return focus ? <Timer key={focus.startedAt} focus={focus} /> : null;
}
