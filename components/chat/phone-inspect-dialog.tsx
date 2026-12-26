"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { clearInspectLog, DEFAULT_INSPECT, inspectNow, inviteToMyPhone, loadInspect, loadInspectLog, respondToInspect, saveInspect, weeklyReport } from "@/lib/phone-inspect";
import { loadCharacters } from "@/lib/character-storage";
import { loadChatSessions } from "@/lib/chat-storage";
import { getEnabledTools } from "@/lib/tool-storage";

const SCOPES = [["chats", "其他私聊和群聊"], ["sms", "和其他人的短信"], ["music", "一起听记录"]] as const;

export function PhoneInspectDialog({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
    const [config, setConfig] = useState(() => loadInspect()[sessionId] ?? DEFAULT_INSPECT);
    const row: React.CSSProperties = { display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 0" };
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

    return createPortal(
        <div className="modal-overlay" data-ui="modal" onClick={onClose}>
            <div className="modal-dialog" data-ui="modal-dialog" onClick={e => e.stopPropagation()}>
                <div className="modal-header" data-ui="modal-header"><h3 className="modal-title">让 TA 查我手机</h3></div>
                <div className="modal-body" data-ui="modal-body" style={{ width: "100%", maxHeight: "60vh", overflowY: "auto" }}>
                    <label style={row}><span>每天定时查</span><input type="checkbox" checked={config.on} onChange={e => setConfig({ ...config, on: e.target.checked })} /></label>
                    <label style={row}><span>时间</span><input type="time" value={config.time} onChange={e => e.target.value && setConfig({ ...config, time: e.target.value })} /></label>
                    <label style={row}><span>随机突击（设定时间后 1 小时内）</span><input type="checkbox" checked={config.random === true} onChange={e => setConfig({ ...config, random: e.target.checked })} /></label>
                    {SCOPES.map(([key, label]) => (
                        <label key={key} style={row}><span>可以看{label}</span><input type="checkbox" checked={config[key]} onChange={e => setConfig({ ...config, [key]: e.target.checked })} /></label>
                    ))}
                    <label style={row}><span>可以调用聊天工具箱</span><input type="checkbox" checked={config.tools !== false} onChange={e => setConfig({ ...config, tools: e.target.checked })} /></label>
                    <label style={row}><span>发送、评论、开关灯等不用我确认（付款仍要确认）</span><input type="checkbox" checked={config.auto === true} disabled={config.tools === false} onChange={e => setConfig({ ...config, auto: e.target.checked })} /></label>
                    <label style={row}><span>周日附带本周小结</span><input type="checkbox" checked={config.weekly === true} onChange={e => setConfig({ ...config, weekly: e.target.checked })} /></label>
                    <details>
                        <summary style={{ padding: "8px 0" }}>工具权限单（{config.allowed ? `已选 ${toolNames.filter(n => allowed.includes(n)).length}` : "全部"}）</summary>
                        {toolNames.length === 0 && <p style={{ fontSize: 12 }}>工具箱里还没有开启的工具</p>}
                        {toolNames.map(name => (
                            <label key={name} style={row}><span>{name}</span><input type="checkbox" disabled={config.tools === false} checked={allowed.includes(name)} onChange={e => setConfig({ ...config, allowed: e.target.checked ? [...allowed, name] : allowed.filter(n => n !== name) })} /></label>
                        ))}
                    </details>
                    <details>
                        <summary style={{ padding: "8px 0" }}>回应和互动</summary>
                        <input type="text" value={reply} onChange={e => setReply(e.target.value)} placeholder="想对 TA 说什么（可不填）" style={{ width: "100%" }} />
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, paddingTop: 8 }}>
                            <button type="button" className="ui-btn ui-btn-ghost" disabled={busy} onClick={() => act(() => respondToInspect(sessionId, "explain", reply))}>解释</button>
                            <button type="button" className="ui-btn ui-btn-ghost" disabled={busy} onClick={() => act(() => respondToInspect(sessionId, "coax", reply))}>撒娇</button>
                            <button type="button" className="ui-btn ui-btn-ghost" disabled={busy} onClick={() => act(() => weeklyReport(sessionId, config))}>现在写周报</button>
                            <button type="button" className="ui-btn ui-btn-ghost" disabled={busy} onClick={() => act(() => inviteToMyPhone(sessionId))}>让 TA 邀请我看手机</button>
                            <button type="button" className="ui-btn ui-btn-ghost" onClick={() => { onClose(); window.dispatchEvent(new CustomEvent("open-app", { detail: { appId: "checkphone" } })); }}>打开查手机</button>
                        </div>
                        {status && <p style={{ fontSize: 12 }}>{status}</p>}
                    </details>
                    <details>
                        <summary style={{ padding: "8px 0" }}>不给 TA 看的聊天（{others.filter(o => hidden.includes(o.id)).length}）</summary>
                        {others.map(o => (
                            <label key={o.id} style={row}><span>{o.name}</span><input type="checkbox" checked={hidden.includes(o.id)} onChange={e => setConfig({ ...config, hidden: e.target.checked ? [...hidden, o.id] : hidden.filter(id => id !== o.id) })} /></label>
                        ))}
                    </details>
                    <details>
                        <summary style={{ padding: "8px 0" }}>工具调用记录（{log.length}）</summary>
                        {log.map((l, i) => <p key={i} style={{ fontSize: 12, whiteSpace: "pre-wrap", wordBreak: "break-all" }}>{l.at}{"\n"}{l.text}</p>)}
                        {log.length > 0 && <button type="button" className="ui-btn ui-btn-ghost" onClick={() => { clearInspectLog(sessionId); setLog([]); }}>清空记录</button>}
                    </details>
                    <p style={{ opacity: .6, fontSize: 12 }}>勾选的内容会发给这个角色使用的 AI 接口。应用打开时才会执行。</p>
                    <button type="button" className="ui-btn ui-btn-ghost" onClick={() => {
                        save();
                        void inspectNow(sessionId, config).catch(e => console.warn("[PhoneInspect]", e));
                    }}>现在就查一次</button>
                </div>
                <div className="modal-footer" data-ui="modal-footer">
                    <button type="button" className="ui-btn ui-btn-ghost" onClick={onClose}>取消</button>
                    <button type="button" className="ui-btn ui-btn-action" onClick={save}>保存</button>
                </div>
            </div>
        </div>,
        document.body,
    );
}
