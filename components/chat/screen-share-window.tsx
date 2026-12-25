"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getScreenShare, screenShareNote, setScreenShare, subscribeScreenShare } from "@/lib/screen-share";
import { CHAT_MESSAGE_PUSHED_EVENT, loadChatMessages, loadChatSessions, pushChatMessage } from "@/lib/chat-storage";
import { loadCharacters } from "@/lib/character-storage";
import { generateBackgroundCompletionRounds, saveBackgroundCompletionRounds } from "@/lib/follow-up-service";

function MiniChat({ sessionId }: { sessionId: string }) {
    const contactId = loadChatSessions().find(s => s.id === sessionId)?.contactId;
    const name = loadCharacters().find(c => c.id === contactId)?.name ?? "TA";
    const [messages, setMessages] = useState(() => loadChatMessages(sessionId, 20));
    const [draft, setDraft] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [small, setSmall] = useState(false);
    const [pos, setPos] = useState({ x: 12, y: 70 });
    const box = useRef<HTMLDivElement>(null);
    const list = useRef<HTMLDivElement>(null);
    const grab = useRef<{ x: number; y: number } | null>(null);
    const abort = useRef<AbortController | null>(null);

    useEffect(() => {
        const refresh = () => setMessages(loadChatMessages(sessionId, 20));
        window.addEventListener(CHAT_MESSAGE_PUSHED_EVENT, refresh);
        // 退出共享时中止还没生成完的回复
        return () => { window.removeEventListener(CHAT_MESSAGE_PUSHED_EVENT, refresh); abort.current?.abort(); };
    }, [sessionId]);
    useEffect(() => { list.current?.scrollTo(0, list.current.scrollHeight); }, [messages, busy, small]);

    async function reply() {
        if (busy) return;
        const note = screenShareNote();
        const controller = new AbortController();
        abort.current = controller;
        setBusy(true);
        setError("");
        try {
            const history = loadChatMessages(sessionId);
            const rounds = await generateBackgroundCompletionRounds(
                loadChatSessions().find(s => s.id === sessionId)!, history,
                { appTags: ["chat", "text"], signal: controller.signal, retryNote: note });
            if (controller.signal.aborted) return;
            const saved = await saveBackgroundCompletionRounds(rounds, sessionId, 0, undefined, history);
            if (!saved.hasVisible) setError("TA 这次没有回复");
            setMessages(loadChatMessages(sessionId, 20));
        } catch (e) {
            if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "生成失败");
        } finally {
            setBusy(false);
        }
    }

    const send = () => {
        const text = draft.trim();
        if (!text || busy) return;
        pushChatMessage({ sessionId, role: "user", content: text });
        setDraft("");
        void reply();
    };

    const move = (e: React.PointerEvent) => {
        if (!grab.current || !box.current) return;
        setPos({
            x: Math.max(0, Math.min(e.clientX - grab.current.x, window.innerWidth - box.current.offsetWidth)),
            y: Math.max(0, Math.min(e.clientY - grab.current.y, window.innerHeight - 48)),
        });
    };

    return (
        <div ref={box} data-screen-share role="dialog" aria-label={`正在和${name}共享屏幕`}
            style={{ position: "fixed", left: pos.x, top: pos.y, zIndex: 9500, width: small ? 190 : "min(280px, calc(100vw - 24px))", borderRadius: 16, overflow: "hidden", background: "#fff", color: "#2b2231", fontSize: 13, boxShadow: "0 10px 30px rgba(38,24,44,.35)" }}>
            <div
                onPointerDown={e => {
                    if ((e.target as HTMLElement).closest("button")) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    grab.current = { x: e.clientX - pos.x, y: e.clientY - pos.y };
                }}
                onPointerMove={move} onPointerUp={() => { grab.current = null; }} onPointerCancel={() => { grab.current = null; }}
                style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 12px", background: "#2b2231", color: "#f8eff3", touchAction: "none", cursor: "move" }}>
                <span style={{ flex: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{name} 在看你的屏幕</span>
                <button type="button" onClick={() => setSmall(!small)} aria-label={small ? "展开" : "收起"} style={{ padding: "0 6px" }}>{small ? "＋" : "－"}</button>
            </div>
            {!small && <>
                <div ref={list} style={{ maxHeight: "30vh", overflowY: "auto", padding: "4px 10px" }}>
                    {messages.filter(m => m.role !== "system").map(m => (
                        <div key={m.id} style={{ display: "flex", justifyContent: m.role === "user" ? "flex-end" : "flex-start", margin: "6px 0" }}>
                            <span style={{ maxWidth: "85%", padding: "6px 10px", borderRadius: 12, whiteSpace: "pre-wrap", wordBreak: "break-word", background: m.role === "user" ? "#f7d3dd" : "#f1edf2" }}>
                                {m.content || `[${m.mediaData?.label || "消息"}]`}
                            </span>
                        </div>
                    ))}
                    {busy && <div style={{ opacity: .5 }}>对方正在输入…</div>}
                    {error && <div style={{ color: "#c0264b" }}>{error}</div>}
                </div>
                <div style={{ display: "flex", gap: 6, padding: "6px 10px" }}>
                    <input value={draft} onChange={e => setDraft(e.target.value)} placeholder="发消息"
                        onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) send(); }}
                        style={{ flex: 1, minWidth: 0, padding: "7px 10px", borderRadius: 10, border: "1px solid #ddd4de", fontSize: 16 }} />
                    <button type="button" onClick={send} disabled={busy || !draft.trim()} style={{ opacity: busy || !draft.trim() ? .4 : 1 }}>发送</button>
                </div>
                <button type="button" onClick={() => void reply()} disabled={busy} style={{ width: "100%", padding: 8, opacity: busy ? .4 : 1 }}>让 TA 看看现在的屏幕</button>
            </>}
            <button type="button" onClick={() => setScreenShare(null)} style={{ width: "100%", padding: 9, background: "#c0264b", color: "#fff" }}>退出共享</button>
        </div>
    );
}

export function ScreenShareHost() {
    const sessionId = useSyncExternalStore(subscribeScreenShare, getScreenShare, () => null);
    return sessionId ? <MiniChat key={sessionId} sessionId={sessionId} /> : null;
}
