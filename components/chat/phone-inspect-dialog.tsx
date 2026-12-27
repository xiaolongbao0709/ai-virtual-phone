"use client";

import { useState, useSyncExternalStore } from "react";
import { PageShell } from "@/components/ui/page-shell";
import { createPortal } from "react-dom";
import { clearInspectLog, DEFAULT_INSPECT, inspectNow, inviteToMyPhone, loadInspect, loadInspectLog, respondToInspect, saveInspect, weeklyReport, getInspectStatus, subscribeInspectStatus, type InspectConfig } from "@/lib/phone-inspect";
import { loadCharacters } from "@/lib/character-storage";
import { loadChatSessions } from "@/lib/chat-storage";
import { getEnabledTools } from "@/lib/tool-storage";

const SCOPES = [["chats", "其他私聊和群聊"], ["sms", "和其他人的短信"], ["music", "一起听记录"]] as const;

export function PhoneInspectDialog({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
    const [config, setConfig] = useState(() => loadInspect()[sessionId] ?? DEFAULT_INSPECT);
    const [log, setLog] = useState(() => loadInspectLog().filter(l => l.sessionId === sessionId));
    const [others] = useState(() => {
        const characters = loadCharacters();
        return loadChatSessions().filter(s => s.id !== sessionId)
            .map(s => ({ id: s.id, name: s.isGroup ? `群聊「${s.groupName}」` : characters.find(c => c.id === s.contactId)?.name ?? "某人" }));
    });
    const hidden = config.hidden ?? [];
    const [toolNames] = useState(() => getEnabledTools("chat").map(t => t.name));
    const allowed = config.allowed ?? toolNames;
    const [reply, setReply] = useState("");
    const [status, setStatus] = useState("");
    const [busy, setBusy] = useState(false);
    const act = async (run: () => Promise<void>) => {
        setBusy(true); setStatus("TA 正在回复…");
        try { await run(); setStatus("已发到私聊"); }
        catch (e) { setStatus(e instanceof Error ? e.message : "失败了"); }
        setBusy(false);
    };
    const save = () => { saveInspect(sessionId, config); onClose(); };
    const view = useSyncExternalStore(subscribeInspectStatus, () => getInspectStatus(sessionId), () => undefined);
    const viewing = view?.state === "viewing";
    const set = (patch: Partial<InspectConfig>) => setConfig({ ...config, ...patch });
    const checkNow = () => {
        saveInspect(sessionId, config);
        void inspectNow(sessionId, config).catch(e => console.warn("[PhoneInspect]", e)).finally(() => setLog(loadInspectLog().filter(l => l.sessionId === sessionId)));
    };

    // 和应用「设置」同一套行样式
    const toggle = (label: string, checked: boolean, onChange: (next: boolean) => void, disabled?: boolean) => (
        <div className="menu-item" key={label}>
            <div className="menu-label-group"><span className="menu-label">{label}</span></div>
            <button type="button" className="ui-toggle" role="switch" aria-label={label} aria-checked={checked} data-checked={checked ? "" : undefined} disabled={disabled} onClick={() => onChange(!checked)}><span className="ui-toggle-knob" /></button>
        </div>
    );
    const action = (label: string, onClick: () => void, disabled?: boolean) => (
        <button type="button" className="menu-item" disabled={disabled} onClick={onClick}><div className="menu-label-group"><span className="menu-label">{label}</span></div></button>
    );

    return createPortal(
        <div className="modal-overlay" data-ui="modal" style={{ display: "block", padding: 0 }}>
            <PageShell title="让 TA 查我手机" onBack={onClose} rightAction={<button type="button" className="ui-link-btn" onClick={save}>保存</button>}>
                <div className="page-menu pi-menu">
                    <div className="menu-group" aria-live="polite">
                        {view && <div className="menu-item">
                            <div className="menu-label-group">
                                <span className="menu-label">{viewing ? "TA 正在查看你的手机…" : view.state === "done" ? "查看完成" : "查看失败"}</span>
                                <span className="menu-desc">{view.step}　{new Date(view.at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}</span>
                            </div>
                            <span className="ui-status-tag">{viewing ? "查看中" : view.state === "done" ? "已看完" : "未完成"}</span>
                        </div>}
                        {view?.seen.map(title => <div className="menu-item" key={title}>
                            <div className="menu-label-group"><span className="menu-desc">{title}</span></div>
                            <span className="menu-desc">{viewing ? "正在看" : "看过"}</span>
                        </div>)}
                        {action(viewing ? "查看中…" : "现在就查一次", checkNow, viewing)}
                    </div>

                    <h3 className="settings-menu-section-title">时间</h3>
                    <div className="menu-group">
                        {toggle("每天定时查", config.on, on => set({ on }))}
                        <div className="menu-item"><div className="menu-label-group"><span className="menu-label">时间</span></div><input type="time" className="ui-input" style={{ width: "auto" }} value={config.time} onChange={e => e.target.value && set({ time: e.target.value })} /></div>
                        {toggle("随机突击（之后 1 小时内）", config.random === true, random => set({ random }))}
                        {toggle("周日附带本周小结", config.weekly === true, weekly => set({ weekly }))}
                    </div>

                    <h3 className="settings-menu-section-title">权限</h3>
                    <div className="menu-group">
                        {SCOPES.map(([key, label]) => toggle(`可以看${label}`, config[key], v => set({ [key]: v })))}
                        {toggle("可以调用聊天工具箱", config.tools !== false, tools => set({ tools }))}
                        {toggle("发送、开关灯等不用确认（付款仍确认）", config.auto === true, auto => set({ auto }), config.tools === false)}
                        <p className="menu-group-desc">勾选的内容会发给这个角色使用的 AI 接口。应用打开时才会执行。</p>
                    </div>

                    <details>
                        <summary className="settings-menu-section-title">工具权限单（{config.allowed ? `已选 ${toolNames.filter(n => allowed.includes(n)).length}` : "全部"}）</summary>
                        <div className="menu-group">
                            {toolNames.length === 0 && <p className="menu-group-desc">工具箱里还没有开启的工具</p>}
                            {toolNames.map(name => toggle(name, allowed.includes(name), v => set({ allowed: v ? [...allowed, name] : allowed.filter(n => n !== name) }), config.tools === false))}
                        </div>
                    </details>
                    <details>
                        <summary className="settings-menu-section-title">不给 TA 看的聊天（{others.filter(o => hidden.includes(o.id)).length}）</summary>
                        <div className="menu-group">{others.map(o => toggle(o.name, hidden.includes(o.id), v => set({ hidden: v ? [...hidden, o.id] : hidden.filter(id => id !== o.id) })))}</div>
                    </details>

                    <h3 className="settings-menu-section-title">回应和互动</h3>
                    <div className="menu-group">
                        <div className="menu-item"><input type="text" className="ui-input" style={{ width: "100%" }} value={reply} onChange={e => setReply(e.target.value)} placeholder="想对 TA 说什么（可不填）" /></div>
                        {action("解释", () => act(() => respondToInspect(sessionId, "explain", reply)), busy)}
                        {action("撒娇", () => act(() => respondToInspect(sessionId, "coax", reply)), busy)}
                        {action("现在写周报", () => act(() => weeklyReport(sessionId, config)), busy)}
                        {action("让 TA 邀请我看手机", () => act(() => inviteToMyPhone(sessionId)), busy)}
                        {action("打开查手机", () => { onClose(); window.dispatchEvent(new CustomEvent("open-app", { detail: { appId: "checkphone" } })); })}
                        {status && <p className="menu-group-desc">{status}</p>}
                    </div>

                    <details>
                        <summary className="settings-menu-section-title">工具调用记录（{log.length}）</summary>
                        <div className="menu-group">
                            {log.map((l, i) => <p key={i} className="menu-group-desc" style={{ whiteSpace: "pre-wrap", wordBreak: "break-all" }}>{l.at}{"\n"}{l.text}</p>)}
                            {log.length > 0 && action("清空记录", () => { clearInspectLog(sessionId); setLog([]); })}
                        </div>
                    </details>
                </div>
            </PageShell>
        </div>,
        document.body,
    );
}

/** 聊天页顶部的查看状态条：查看中才出现 */
export function PhoneInspectBanner({ sessionId, onClick }: { sessionId: string; onClick: () => void }) {
    const view = useSyncExternalStore(subscribeInspectStatus, () => getInspectStatus(sessionId), () => undefined);
    if (view?.state !== "viewing") return null;
    return <button type="button" className="ui-status-tag" aria-live="polite" onClick={onClick} style={{ position: "absolute", top: "calc(var(--page-header-safe-top, 48px) + 52px)", left: "50%", transform: "translateX(-50%)", zIndex: 30, whiteSpace: "nowrap" }}>TA 正在查看你的手机…</button>;
}
