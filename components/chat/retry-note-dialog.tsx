"use client";

import { useState } from "react";
import { createPortal } from "react-dom";

/** 长按「重试」后弹出：原因可留空，留空就是普通重试。 */
export function RetryNoteDialog({ onConfirm, onCancel, canRemember }: { onConfirm: (reason: string, remember: boolean) => void; onCancel: () => void; canRemember?: boolean }) {
    const [reason, setReason] = useState("");
    const [remember, setRemember] = useState(false);
    const stop = (e: React.SyntheticEvent) => e.stopPropagation();

    return createPortal(
        <div
            className="modal-overlay"
            data-ui="modal"
            onClick={e => { e.stopPropagation(); onCancel(); }}
            onPointerDown={stop}
            onTouchStart={stop}
            onContextMenu={stop}
        >
            <div className="modal-dialog" data-ui="modal-dialog" onClick={stop}>
                <div className="modal-header" data-ui="modal-header">
                    <h3 className="modal-title">重试</h3>
                </div>
                <div className="modal-body" data-ui="modal-body">
                    <textarea
                        className="ui-textarea"
                        style={{ width: "100%", minHeight: 96 }}
                        value={reason}
                        onChange={e => setReason(e.target.value)}
                        placeholder="为什么要重试？例如：语气太冷淡了（可不填）"
                    />
                    {canRemember && <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10 }}>
                        <input type="checkbox" checked={remember} disabled={!reason.trim()} onChange={e => setRemember(e.target.checked)} />
                        以后都记住
                    </label>}
                </div>
                <div className="modal-footer" data-ui="modal-footer">
                    <button type="button" className="ui-btn ui-btn-ghost" onClick={onCancel}>取消</button>
                    <button type="button" className="ui-btn ui-btn-action" onClick={() => onConfirm(reason, remember)}>重试</button>
                </div>
            </div>
        </div>,
        document.body,
    );
}
