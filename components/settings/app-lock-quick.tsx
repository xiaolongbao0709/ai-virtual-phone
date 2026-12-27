"use client";

import { useState, type CSSProperties } from "react";
import type { LockHistory } from "@/lib/app-lock";
import { loadPresets, loadReport, savePresets, writeWeekReport, type LockPreset } from "@/lib/app-lock-extra-web";

const card: CSSProperties = { padding: 16, borderRadius: 20, border: "1px solid rgba(128,128,128,.22)", background: "rgba(128,128,128,.07)", display: "flex", flexDirection: "column", gap: 10 };
const row: CSSProperties = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" };

export function AppLockPresets({ current, disabled, onStart }: {
    current: Omit<LockPreset, "id" | "name">; disabled: boolean; onStart: (preset: LockPreset) => void;
}) {
    const [presets, setPresets] = useState(loadPresets);
    const [name, setName] = useState("");
    const update = (next: LockPreset[]) => { setPresets(next); savePresets(next); };
    return (
        <section style={card}>
            <p>一键方案</p>
            {presets.map(p => (
                <div key={p.id} style={{ ...row, justifyContent: "space-between" }}>
                    <span>{p.name}<br /><small style={{ opacity: .6 }}>{p.minutes} 分钟{p.task ? ` · ${p.task}` : ""}</small></span>
                    <span style={row}>
                        <button type="button" className="ui-btn ui-btn-action" disabled={disabled} onClick={() => onStart(p)}>开始</button>
                        <button type="button" className="ui-btn ui-btn-ghost" onClick={() => update(presets.filter(x => x.id !== p.id))}>删除</button>
                    </span>
                </div>
            ))}
            <div style={row}>
                <input className="ui-input" style={{ flex: 1, minWidth: 0 }} value={name} onChange={e => setName(e.target.value)} placeholder="方案名，如：背单词" />
                <button type="button" className="ui-btn ui-btn-ghost" disabled={!name.trim() || current.minutes < 1} onClick={() => { update([...presets, { ...current, id: String(Date.now()), name: name.trim() }]); setName(""); }}>存为方案</button>
            </div>
            <p className="menu-group-desc">保存当前选的时长、监督角色和要做的事。</p>
        </section>
    );
}

export function AppLockReport({ history, sessionId, onNotice }: { history: LockHistory[]; sessionId: string; onNotice: (msg: string) => void }) {
    const [report, setReport] = useState(loadReport);
    const [busy, setBusy] = useState(false);
    const write = async () => {
        setBusy(true);
        try { setReport(await writeWeekReport(history, sessionId)); }
        catch (e) { onNotice(e instanceof Error ? e.message : String(e)); }
        finally { setBusy(false); }
    };
    return (
        <section style={card}>
            <p>TA 的专注周报</p>
            {report && <p style={{ padding: "12px 16px", borderRadius: 16, background: "rgba(240,166,184,.18)", whiteSpace: "pre-wrap" }}>{report.text}<br /><small style={{ opacity: .6 }}>{report.from} · {new Date(report.at).toLocaleDateString("zh-CN")}</small></p>}
            <button type="button" className="ui-btn ui-btn-action" disabled={busy} onClick={() => void write()}>{busy ? "TA 在写…" : "写本周总结"}</button>
        </section>
    );
}
