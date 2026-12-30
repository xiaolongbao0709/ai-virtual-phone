"use client";

import { useEffect, useState, type ReactNode } from "react";
import { getTtsVolume } from "@/lib/tts-service";

/** 通话里的附加功能收在右上角一个按钮里。收起时只是隐藏，不卸载（背景音继续放） */
export function CallTools({ children, open: controlled, onOpenChange }: { children: ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void }) {
    const [inner, setInner] = useState(false);
    const open = controlled ?? inner;
    const setOpen = onOpenChange ?? setInner;
    // 上次把语音音量拖到了 0：直接展开面板，免得不知道为什么没声音
    useEffect(() => {
        if (getTtsVolume() <= 0.001) setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return (
        <>
            {open && <div className="call-tools-shade" onClick={() => setOpen(false)} />}
            <button type="button" className="call-tools-btn" aria-label="通话设置" aria-expanded={open} onClick={() => setOpen(!open)}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" />
                </svg>
            </button>
            <div className="call-tools-panel" hidden={!open}>{children}</div>
        </>
    );
}
