"use client";

import { useState, type ReactNode } from "react";
import { getChatImageFromIndexedDB } from "@/lib/chat-asset-storage";

/** 给图片气泡加上“实况”播放按钮 */
export function LivePhoto({ videoRef, children }: { videoRef?: string; children: ReactNode }) {
    const [src, setSrc] = useState<string | null>(null);
    if (!videoRef) return <>{children}</>;
    const toggle = async (e: React.MouseEvent) => {
        e.stopPropagation();
        setSrc(src ? null : await getChatImageFromIndexedDB(videoRef));
    };
    return (
        <div style={{ position: "relative", display: "inline-block" }}>
            {children}
            {src && (
                <video src={src} autoPlay playsInline onEnded={() => setSrc(null)} onClick={() => setSrc(null)}
                    style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", borderRadius: 8 }} />
            )}
            <button type="button" onClick={toggle}
                style={{ position: "absolute", top: 6, left: 6, padding: "2px 8px", borderRadius: 999, background: "rgba(0,0,0,.55)", color: "#fff", fontSize: 11 }}>
                {src ? "停止" : "▶ 实况"}
            </button>
        </div>
    );
}
