"use client";

import { useSyncExternalStore } from "react";

import {
    getActiveCall,
    getActiveCallServerSnapshot,
    subscribeActiveCall,
} from "@/lib/call-session-store";

/**
 * 常驻通话层 —— 由 desktop-shell 在桌面壳里渲染，不随聊天页卸载。
 *
 * 当前是【探针阶段】（docs/call-feature-porting-guide.md §六 第 1 步）：
 * 只验证两件事——
 *   1. 改动模块加载图（desktop-shell 多 import 一层）不会引发 TDZ 白屏（坑 6）；
 *   2. useSyncExternalStore 的三件套接对了（缺第三个参数 SSR 直接报错，快照不稳会无限重渲染，坑 9）。
 *
 * 所以这里【刻意不 import 三个通话屏】：一旦通话屏被拉进 desktop-shell 的模块图，
 * 风险面就从「状态模块」扩大到「整个通话实现」，探针就失去隔离意义了。
 * 通话屏渲染、小窗、原生浮窗接线在下一步接进来——那时通话屏才会拿到
 * minimized / onMinimize / onRestore 三个 props。
 *
 * 现阶段 startCall() 还没有任何调用方，所以本组件恒渲染 null，行为零变化。
 */
export function CallLayer() {
    const call = useSyncExternalStore(
        subscribeActiveCall,
        getActiveCall,
        getActiveCallServerSnapshot,
    );

    if (!call) return null;

    // 占位：不可见、不占位、不吃事件，只用于在开发面板里确认「常驻层拿到了哪一路通话」
    return (
        <div
            data-call-layer-probe=""
            data-session-id={call.sessionId}
            data-character-id={call.characterId ?? ""}
            data-kind={call.kind}
            data-minimized={call.minimized ? "1" : "0"}
            aria-hidden
            style={{ display: "none" }}
        />
    );
}
