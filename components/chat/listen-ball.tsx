"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

const SIZE = 60;
const POS_KEY = "listen-ball-pos";
type Pos = { side: "left" | "right"; y: number };

const css = `
.lb-layer{position:absolute;inset:0;z-index:40;pointer-events:none;overflow:hidden}
.lb-ball{position:absolute;width:${SIZE}px;height:${SIZE}px;pointer-events:auto;touch-action:none;border-radius:50%;padding:3px;filter:drop-shadow(0 6px 10px rgba(38,24,44,.35));transition:left .2s,right .2s}
.lb-disc{display:grid;place-items:center;width:100%;height:100%;border-radius:50%;background:repeating-radial-gradient(circle,#2b2231 0 2px,#3a2f42 2px 3px)}
.lb-cover{width:34px;height:34px;border-radius:50%;object-fit:cover;background:#f0a6b8;display:grid;place-items:center;color:#2b2231;font-size:18px}
.lb-spin{animation:lb-spin 8s linear infinite}
.lb-avatar{position:absolute;right:-3px;bottom:-3px;width:26px;height:26px;border-radius:50%;object-fit:cover;border:2px solid #fff;background:#f0a6b8;color:#2b2231;display:grid;place-items:center;font-size:12px}
.lb-card{position:absolute;width:min(264px,calc(100% - 24px));pointer-events:auto;padding:14px;border-radius:20px;background:rgba(43,34,49,.96);color:#f8eff3;font-size:12px;box-shadow:0 12px 32px rgba(38,24,44,.4)}
.lb-note{position:absolute;max-width:65%;padding:6px 10px;border-radius:12px;background:rgba(43,34,49,.94);color:#f8eff3;font-size:12px}
@keyframes lb-spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.lb-spin{animation:none}.lb-ball{transition:none}}
`;

function loadPos(): Pos {
    try {
        const p = JSON.parse(localStorage.getItem(POS_KEY) || "");
        if ((p.side === "left" || p.side === "right") && Number.isFinite(p.y)) return p;
    } catch { /* 第一次使用 */ }
    return { side: "right", y: 0.18 };
}

type Props = {
    name: string; avatar?: string; cover?: string;
    spinning: boolean; progress: number; notice: string;
    open: boolean; onOpenChange: (open: boolean) => void;
    children: ReactNode;
};

export function ListenBall({ name, avatar, cover, spinning, progress, notice, open, onOpenChange, children }: Props) {
    const layer = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState(loadPos);
    const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
    const start = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
    const skipClick = useRef(false);
    const [noteShown, setNoteShown] = useState("");
    useEffect(() => {
        setNoteShown(notice);
        const timer = window.setTimeout(() => setNoteShown(""), 4000);
        return () => window.clearTimeout(timer);
    }, [notice]);

    // 纵向按比例存，避开顶部标题栏和底部输入框
    const top = `calc(70px + env(safe-area-inset-top, 0px) + (100% - 240px) * ${pos.y})`;
    const edge = { [pos.side]: 8 };

    const down = (e: React.PointerEvent<HTMLButtonElement>) => {
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        skipClick.current = false;
        start.current = { x: e.clientX, y: e.clientY, left: el.offsetLeft, top: el.offsetTop, moved: false };
    };
    const move = (e: React.PointerEvent) => {
        const s = start.current, box = layer.current;
        if (!s || !box) return;
        const dx = e.clientX - s.x, dy = e.clientY - s.y;
        if (!s.moved && Math.hypot(dx, dy) < 6) return;
        s.moved = true;
        onOpenChange(false);
        setDrag({
            x: Math.max(0, Math.min(s.left + dx, box.clientWidth - SIZE)),
            y: Math.max(0, Math.min(s.top + dy, box.clientHeight - SIZE)),
        });
    };
    const up = () => {
        const s = start.current, box = layer.current;
        start.current = null;
        if (!s?.moved || !drag || !box) return;
        skipClick.current = true;
        const next: Pos = {
            side: drag.x + SIZE / 2 < box.clientWidth / 2 ? "left" : "right",
            y: Math.max(0, Math.min(1, (drag.y - 70) / Math.max(1, box.clientHeight - 240))),
        };
        localStorage.setItem(POS_KEY, JSON.stringify(next));
        setPos(next);
        setDrag(null);
    };

    // 卡片在球的下方；球靠近底部时改到上方
    const cardPlace = pos.y > 0.5 ? { bottom: `calc(100% - ${top} + 8px)` } : { top: `calc(${top} + ${SIZE + 8}px)` };

    return (
        <div ref={layer} className="lb-layer">
            <style>{css}</style>
            <button type="button" className="lb-ball" aria-expanded={open} aria-label={`和${name}一起听`}
                style={{
                    ...(drag ? { left: drag.x, top: drag.y, transition: "none" } : { ...edge, top }),
                    background: `conic-gradient(#f0a6b8 ${progress * 360}deg, rgba(255,255,255,.75) 0deg)`,
                }}
                onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
                onClick={() => { if (!skipClick.current) onOpenChange(!open); skipClick.current = false; }}>
                <span className="lb-disc">
                    {cover ? <img src={cover} alt="" draggable={false} className={`lb-cover ${spinning ? "lb-spin" : ""}`} />
                        : <span className={`lb-cover ${spinning ? "lb-spin" : ""}`}>♫</span>}
                </span>
                {avatar ? <img src={avatar} alt="" draggable={false} className="lb-avatar" />
                    : <span className="lb-avatar">{name.slice(0, 1)}</span>}
            </button>
            {open && <div className="lb-card" style={{ ...edge, ...cardPlace }}>{children}</div>}
            {!open && !drag && noteShown && <div className="lb-note" style={{ [pos.side]: SIZE + 14, top: `calc(${top} + 16px)` }}>{noteShown}</div>}
        </div>
    );
}
