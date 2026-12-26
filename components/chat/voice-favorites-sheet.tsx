"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { downloadVoice, loadVoiceFavorites, removeVoiceFavorite, type VoiceFavorite } from "@/lib/voice-favorites";

export function VoiceFavoritesSheet({ onClose, onSend }: { onClose: () => void; onSend: (f: VoiceFavorite) => void }) {
    const [tip, setTip] = useState("");
    const [list, setList] = useState(loadVoiceFavorites);
    const [playing, setPlaying] = useState("");
    const audio = useRef<HTMLAudioElement | null>(null);
    useEffect(() => () => { audio.current?.pause(); }, []);

    function toggle(id: string, src: string) {
        audio.current?.pause();
        if (playing === id) return setPlaying("");
        const next = new Audio(src);
        audio.current = next;
        next.onended = next.onerror = () => setPlaying("");
        setPlaying(id);
        next.play().catch(() => setPlaying(""));
    }

    function remove(id: string) {
        if (playing === id) { audio.current?.pause(); setPlaying(""); }
        removeVoiceFavorite(id);
        setList(loadVoiceFavorites());
    }

    return createPortal(
        <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 9999, display: "flex", alignItems: "flex-end", justifyContent: "center", background: "#0008", padding: "16px 12px calc(env(safe-area-inset-bottom, 0px) + 16px)" }}>
            <div onClick={e => e.stopPropagation()} style={{ width: "100%", maxWidth: 420, maxHeight: "70vh", overflowY: "auto", padding: 18, borderRadius: 26, background: "var(--c-bg, #fff)", color: "var(--c-text, #222)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <b style={{ fontSize: 20 }}>收藏语音</b>
                    <button type="button" onClick={onClose}>关闭</button>
                </div>
                {tip && <p role="status" style={{ fontSize: 13, color: "#007aff", paddingTop: 8 }}>{tip}</p>}
                {!list.length && <p style={{ opacity: 0.55, padding: "16px 0" }}>长按语音条，点“收藏语音”就能存到这里</p>}
                {list.map(f => (
                    <div key={f.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "12px 0", borderBottom: "1px solid #8883" }}>
                        <button type="button" aria-label={playing === f.id ? "停止" : "播放"} onClick={() => toggle(f.id, f.audio)} style={{ width: 40, height: 40, flexShrink: 0, borderRadius: "50%", background: "#8882" }}>{playing === f.id ? "■" : "▶"}</button>
                        <div style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
                            {f.text}
                            <small style={{ display: "block", opacity: 0.55 }}>{f.name} · {new Date(f.savedAt).toLocaleDateString("zh-CN")}</small>
                            <div style={{ display: "flex", gap: 18, marginTop: 6, fontSize: 13 }}>
                                <button type="button" style={{ color: "#007aff" }} onClick={() => onSend(f)}>发给TA</button>
                                <button type="button" style={{ color: "#007aff" }} onClick={() => void downloadVoice(f.audio, f.text).then(setTip, e => setTip(e.message || "下载失败"))}>下载</button>
                                <button type="button" style={{ opacity: 0.55 }} onClick={() => remove(f.id)}>删除</button>
                            </div>
                        </div>
                    </div>
                ))}
            </div>
        </div>,
        document.body,
    );
}
