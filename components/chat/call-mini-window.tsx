"use client";

// 缩小后的通话小窗：可拖动，旁边气泡显示角色最新消息
import { useEffect, useRef, useState } from "react";

type Props = { image: string; name: string; label: string; message?: { id: string; text: string }; onRestore?: () => void };

export function CallMiniWindow({ image, name, label, message, onRestore }: Props) {
    const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
    const [visible, setVisible] = useState(true);
    const [rightHalf, setRightHalf] = useState(false);
    const drag = useRef<{ px: number; py: number; x: number; y: number; moved: boolean } | null>(null);
    const dragged = useRef(false);

    useEffect(() => {
        setVisible(true);
        const timer = setTimeout(() => setVisible(false), 12_000);
        return () => clearTimeout(timer);
    }, [message?.id]);

    return (
        <div className="absolute z-[90]" style={pos ? { left: pos.x, top: pos.y } : { left: 12, top: "40%" }}>
            <button
                type="button"
                className="call-mini-window"
                style={{ position: "relative", left: 0, top: 0, transform: "none", touchAction: "none", backgroundImage: `url(${image})` }}
                aria-label={label}
                title="拖动可移动，点击返回通话"
                onPointerDown={(e) => {
                    const box = e.currentTarget.parentElement as HTMLElement;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    dragged.current = false;
                    drag.current = { px: e.clientX, py: e.clientY, x: box.offsetLeft, y: box.offsetTop, moved: false };
                }}
                onPointerMove={(e) => {
                    const d = drag.current;
                    if (!d) return;
                    const dx = e.clientX - d.px, dy = e.clientY - d.py;
                    if (!d.moved && Math.hypot(dx, dy) < 6) return;
                    d.moved = dragged.current = true;
                    const box = e.currentTarget.parentElement as HTMLElement;
                    const area = box.offsetParent as HTMLElement | null;
                    const maxX = (area?.clientWidth ?? window.innerWidth) - e.currentTarget.offsetWidth;
                    const maxY = (area?.clientHeight ?? window.innerHeight) - e.currentTarget.offsetHeight;
                    const x = Math.max(0, Math.min(maxX, d.x + dx));
                    setPos({ x, y: Math.max(0, Math.min(maxY, d.y + dy)) });
                    setRightHalf(x > maxX / 2);
                }}
                onPointerUp={() => { drag.current = null; }}
                onPointerCancel={() => { drag.current = null; }}
                onClick={() => { if (!dragged.current) onRestore?.(); }}
            >
                <span className="call-mini-window-overlay" />
                <span className="call-mini-window-name">{name}</span>
            </button>
            {visible && message && (
                <button
                    type="button"
                    onClick={() => setVisible(false)}
                    className={`absolute top-0 w-48 rounded-2xl bg-black/80 px-3 py-2 text-left text-sm text-white shadow-lg line-clamp-4 ${rightHalf ? "right-full mr-2" : "left-full ml-2"}`}
                >
                    {message.text}
                </button>
            )}
        </div>
    );
}
