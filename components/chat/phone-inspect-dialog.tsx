"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { DEFAULT_INSPECT, inspectNow, loadInspect, saveInspect } from "@/lib/phone-inspect";

const SCOPES = [["chats", "其他私聊和群聊"], ["sms", "和其他人的短信"], ["music", "一起听记录"]] as const;

export function PhoneInspectDialog({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
    const [config, setConfig] = useState(() => loadInspect()[sessionId] ?? DEFAULT_INSPECT);
    const row: React.CSSProperties = { display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 0" };
    const save = () => { saveInspect(sessionId, config); onClose(); };

    return createPortal(
        <div className="modal-overlay" data-ui="modal" onClick={onClose}>
            <div className="modal-dialog" data-ui="modal-dialog" onClick={e => e.stopPropagation()}>
                <div className="modal-header" data-ui="modal-header"><h3 className="modal-title">让 TA 查我手机</h3></div>
                <div className="modal-body" data-ui="modal-body" style={{ width: "100%" }}>
                    <label style={row}><span>每天定时查</span><input type="checkbox" checked={config.on} onChange={e => setConfig({ ...config, on: e.target.checked })} /></label>
                    <label style={row}><span>时间</span><input type="time" value={config.time} onChange={e => e.target.value && setConfig({ ...config, time: e.target.value })} /></label>
                    {SCOPES.map(([key, label]) => (
                        <label key={key} style={row}><span>可以看{label}</span><input type="checkbox" checked={config[key]} onChange={e => setConfig({ ...config, [key]: e.target.checked })} /></label>
                    ))}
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
