"use client";
// 仿 iMessage 的图片堆叠：左右滑动切换
import { useRef, useState, type ReactNode, type TouchEvent } from "react";

type Props = { count: number; index: number; onIndex: (i: number) => void; renderCard: (i: number) => ReactNode };

export function ChatImageStack({ count, index, onIndex, renderCard }: Props) {
    const start = useRef<{ x: number; y: number } | null>(null);
    const top = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    const go = (step: number) => onIndex((index + step + count) % count);
    const move = (e: TouchEvent) => {
        e.stopPropagation(); // 不触发「滑动引用」
        if (!start.current || !top.current) return;
        const dx = e.touches[0].clientX - start.current.x;
        if (Math.abs(dx) > Math.abs(e.touches[0].clientY - start.current.y)) top.current.style.transform = `translateX(${dx}px) rotate(${dx / 18}deg)`;
    };
    const end = (e: TouchEvent) => {
        e.stopPropagation();
        const from = start.current;
        start.current = null;
        if (top.current) top.current.style.transform = "";
        if (!from) return;
        const dx = e.changedTouches[0].clientX - from.x;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(e.changedTouches[0].clientY - from.y)) go(dx < 0 ? 1 : -1);
    };
    const toggle = (label: string) => (
        <button type="button" className="wx-only chat-img-stack-expand" onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); setOpen(!open); }}>{label}</button>
    );
    if (open) return (
        <div className="chat-img-stack-open">
            {Array.from({ length: count }, (_, i) => <div key={i}>{renderCard(i)}</div>)}
            {toggle("收起")}
        </div>
    );
    return (
        <div className="chat-img-stack" onTouchStart={e => { e.stopPropagation(); start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
            onTouchMove={move} onTouchEnd={end} onTouchCancel={end}>
            <div className="chat-img-stack-deck">
                {Array.from({ length: Math.min(count, 3) }, (_, depth) => {
                    const i = (index + depth) % count;
                    return <div key={i} ref={depth === 0 ? top : undefined} className="chat-img-stack-card" data-depth={depth}>{renderCard(i)}</div>;
                })}
            </div>
            <button type="button" className="chat-img-stack-count" onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); go(1); }}>{index + 1} / {count}</button>
            {toggle(`展开 ${count}`)}
        </div>
    );
}
