"use client";

import { useEffect, useState, type ReactNode } from "react";
import { getChatImageFromIndexedDB } from "@/lib/chat-asset-storage";

/** 给图片气泡加上“实况”播放按钮 */
export function LivePhoto({ videoRef, children }: { videoRef?: string; children: ReactNode }) {
    const [src, setSrc] = useState<string | null>(null);
    useEffect(() => () => { if (src) URL.revokeObjectURL(src); }, [src]);
    if (!videoRef) return <>{children}</>;
    const toggle = async (e: React.MouseEvent) => {
        e.stopPropagation();
        if (src) return setSrc(null);
        const data = await getChatImageFromIndexedDB(videoRef);
        // 转成 blob 地址，iPhone 上比超长的 data 地址稳定
        if (data) setSrc(URL.createObjectURL(await (await fetch(data)).blob()));
    };
    return (
        <div style={{ position: "relative", display: "inline-block" }}>
            {children}
            {src && (
                <video src={src} autoPlay playsInline controls onEnded={() => setSrc(null)} onClick={e => e.stopPropagation()}
                    style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", borderRadius: 8 }} />
            )}
            <button type="button" onClick={toggle}
                style={{ position: "absolute", top: 6, left: 6, padding: "2px 8px", borderRadius: 999, background: "rgba(0,0,0,.55)", color: "#fff", fontSize: 11 }}>
                {src ? "停止" : "▶ 实况"}
            </button>
        </div>
    );
}
