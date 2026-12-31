import { useEffect, useRef, type PointerEvent, type MouseEvent } from "react";

/** 通话字幕里的报错（⚠️ 开头）长按删除；普通字幕不受影响 */
export function useCallErrorDelete(remove: (id: string) => void) {
    const press = useRef({ timer: 0, x: 0, y: 0 });
    const cancel = () => window.clearTimeout(press.current.timer);
    useEffect(() => cancel, []);

    return (id: string, text: string) => text.startsWith("⚠️") ? {
        onPointerDown: (e: PointerEvent) => {
            cancel();
            press.current = { x: e.clientX, y: e.clientY, timer: window.setTimeout(() => remove(id), 500) };
        },
        // 手指移动超过 10px 视为滚动字幕，不删除
        onPointerMove: (e: PointerEvent) => {
            if (Math.abs(e.clientX - press.current.x) > 10 || Math.abs(e.clientY - press.current.y) > 10) cancel();
        },
        onPointerUp: cancel,
        onPointerCancel: cancel,
        onPointerLeave: cancel,
        // 安卓长按和电脑右键会走这里
        onContextMenu: (e: MouseEvent) => { e.preventDefault(); cancel(); remove(id); },
        style: { userSelect: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none", pointerEvents: "auto", cursor: "pointer" } as const,
    } : {};
}
