"use client";

import { useEffect, useRef, useState } from "react";
import MiniAppWindow from "@/components/music/mini-app-window";
import { PhoneChatApp } from "./phone-chat-app";
import { readScreenText, setScreenShare } from "@/lib/screen-share";
import { loadChatMessages, loadChatSessions } from "@/lib/chat-storage";
import { loadCharacters } from "@/lib/character-storage";
import { generateBackgroundCompletionRounds, saveBackgroundCompletionRounds } from "@/lib/follow-up-service";

const css = `
@keyframes share-dot{50%{opacity:.25}}
.mini-app-window.share-window{z-index:9000;width:auto;border-radius:22px;border:2px solid #2b2231;box-shadow:0 18px 44px rgba(38,24,44,.38)}
.mini-app-window.share-window .mini-app-titlebar{background:#2b2231;border:0}
.mini-app-window.share-window .mini-app-title{color:#f8eff3;font-size:12px}
.mini-app-window.share-window .mini-app-title::before{content:"";display:inline-block;width:7px;height:7px;margin-right:6px;border-radius:50%;background:#ff6b8a;animation:share-dot 1.6s ease-in-out infinite}
.mini-app-window.share-window .mini-app-btn{color:#f8eff3}
.share-bar{flex-shrink:0;height:78px;padding:6px 8px;background:#2b2231;color:#f8eff3;font-size:11px}
.share-status{height:22px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;opacity:.75;text-align:center}
.share-actions{display:flex;gap:6px}
.share-actions button{flex:1;height:36px;border-radius:99px;background:rgba(255,255,255,.14)}
.share-actions button:last-child{background:#e5486b;font-weight:600}
.share-actions button:disabled{opacity:.45}
@media (prefers-reduced-motion:reduce){.mini-app-window.share-window .mini-app-title::before{animation:none}}
`;

/** 共享屏幕时的小窗：复用现成的迷你聊天窗，可拖动、可缩放 */
export function ScreenShareWindow({ sessionId }: { sessionId: string }) {
    const contactId = loadChatSessions().find(s => s.id === sessionId)?.contactId;
    const name = loadCharacters().find(c => c.id === contactId)?.name ?? "TA";
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState("发消息时 TA 会看到当前屏幕");
    const abort = useRef<AbortController | null>(null);
    useEffect(() => () => abort.current?.abort(), []);
    const exit = () => setScreenShare(null);

    async function look() {
        const session = loadChatSessions().find(s => s.id === sessionId);
        if (!session || busy) return;
        const controller = new AbortController();
        abort.current = controller;
        setBusy(true);
        setStatus(`读到 ${readScreenText().length} 个字，等 TA 回复…`);
        try {
            const history = loadChatMessages(sessionId);
            // 屏幕内容由聊天引擎在共享期间自动带上
            const rounds = await generateBackgroundCompletionRounds(session, history, { appTags: ["chat", "text"], signal: controller.signal });
            if (controller.signal.aborted) return;
            const saved = await saveBackgroundCompletionRounds(rounds, sessionId, 0, undefined, history);
            setStatus(saved.hasVisible ? "TA 回复了" : "TA 返回了空内容，再点一次试试");
        } catch (error) {
            if (!controller.signal.aborted) setStatus(error instanceof Error ? error.message : "生成失败");
        } finally {
            setBusy(false);
        }
    }

    return (
        <>
            <style>{css}</style>
            <MiniAppWindow className="share-window" title={`${name} 在看你的屏幕`} onClose={exit}
                defaultWidth={230} defaultHeight={430} minWidth={200} minHeight={240}
                footer={
                    <div className="share-bar">
                        <div className="share-status" role="status" title={status}>{status}</div>
                        <div className="share-actions">
                            <button type="button" onClick={() => void look()} disabled={busy}>{busy ? "正在看…" : "让 TA 看看"}</button>
                            <button type="button" onClick={exit}>退出共享</button>
                        </div>
                    </div>
                }>
                <PhoneChatApp onClose={exit} initialSessionId={sessionId} />
            </MiniAppWindow>
        </>
    );
}
