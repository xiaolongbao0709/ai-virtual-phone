// lib/call-session-store.ts
//
// 全局通话状态的唯一真值。叶子模块：零外部依赖，任何层都能安全引用。
//
// 三条硬约束（见 docs/call-feature-porting-guide.md §一 与坑 9）：
// 1. 只存「身份」——sessionId / characterId / kind，绝不存会话对象或角色对象。
//    常驻层与浮窗一律按 id 现取，否则角色改名、换头像后显示的还是旧值。
// 2. getActiveCall 必须返回稳定引用。useSyncExternalStore 每次渲染都会调它，
//    返回 { ...activeCall } 会被判定成「快照一直在变」→ 无限重渲染。
// 3. 必须给第三个参数（server snapshot），否则 SSR 阶段直接抛错。
//
// 时长不在这里累加：只记 startedAt（墙钟），需要秒数时现算。
// 两套时钟对不上（坑 14）的根因就是各数各的，这里只留一个基准点。

export type CallKind = "voice" | "video" | "group";

export type CallIdentity = {
    sessionId: string;
    /** 单聊 = 对方角色 id；群聊 = null（群成员每次按 id 现取） */
    characterId: string | null;
    kind: CallKind;
    /** 群聊时区分语音 / 视频布局；单聊等于 kind */
    mediaType: "voice" | "video";
    /** 谁发起的：用户手动拨打 / 角色来电 */
    initiator: "user" | "character";
    /** 角色来电时带名字，供来电横幅展示 */
    initiatorName?: string;
    /** 接通时刻（墙钟 ms）。通话时长一律由它推算，不另建计数器 */
    startedAt: number;
};

export type ActiveCall = CallIdentity & {
    /** 缩成小窗还是全屏 */
    minimized: boolean;
};

/** 挂断事件：常驻在 desktop-shell 里监听，因为挂断时聊天页未必还挂载着 */
export const CHAT_CALL_ENDED_EVENT = "chat-call-ended";

export type CallEndedDetail = {
    sessionId: string;
    characterId: string | null;
    kind: CallKind;
    startedAt: number;
    durationSeconds: number;
};

let activeCall: ActiveCall | null = null;
const listeners = new Set<() => void>();

function emit(): void {
    for (const listener of listeners) listener();
}

function setActiveCall(next: ActiveCall | null): void {
    // 引用不变就不通知：这也是「快照稳定」的一半
    if (next === activeCall) return;
    activeCall = next;
    emit();
}

// ── 订阅（useSyncExternalStore 三件套）────────────────

export function subscribeActiveCall(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

/** 必须原样返回引用，不要展开 / 不要 clone */
export function getActiveCall(): ActiveCall | null {
    return activeCall;
}

export function getActiveCallServerSnapshot(): ActiveCall | null {
    return null;
}

// ── 查询 ─────────────────────────────────────────────

export function hasActiveCall(): boolean {
    return activeCall !== null;
}

export function isCallActiveForSession(sessionId: string): boolean {
    return activeCall?.sessionId === sessionId;
}

/** 已通话秒数（墙钟推算，只在同一处产生） */
export function getActiveCallElapsedSeconds(): number {
    if (!activeCall) return 0;
    return Math.max(0, Math.floor((Date.now() - activeCall.startedAt) / 1000));
}

// ── 动作 ─────────────────────────────────────────────

export type StartCallInput = Omit<CallIdentity, "startedAt">;

/**
 * 发起通话。
 * 已有通话时不覆盖，直接返回现有通话——避免两路通话同时存在（两套音频、两个浮窗）。
 * 调用方拿到返回值后应判断 sessionId 是否是自己这一路；不是就别再开自己的界面。
 */
export function startCall(input: StartCallInput): ActiveCall {
    if (activeCall && activeCall.sessionId === input.sessionId && activeCall.kind === input.kind) {
        // 同一路重复发起（比如连点两次拨打），按「恢复」处理
        if (activeCall.minimized) restoreCall();
        return activeCall;
    }
    if (activeCall) return activeCall;

    setActiveCall({
        sessionId: input.sessionId,
        characterId: input.characterId ?? null,
        kind: input.kind,
        mediaType: input.mediaType,
        initiator: input.initiator,
        initiatorName: input.initiatorName,
        startedAt: Date.now(),
        minimized: false,
    });
    return activeCall as ActiveCall;
}

/** 缩成小窗：全屏界面卸载，但通话状态留着 */
export function minimizeCall(): void {
    if (!activeCall || activeCall.minimized) return;
    setActiveCall({ ...activeCall, minimized: true });
}

export function restoreCall(): void {
    if (!activeCall || !activeCall.minimized) return;
    setActiveCall({ ...activeCall, minimized: false });
}

/**
 * 挂断：先清状态再派发事件，保证监听方拿到的是一致快照。
 * 事件必须由常驻层（desktop-shell）监听——挂断那一刻聊天页可能已经卸载了。
 */
export function endCall(): void {
    const ended = activeCall;
    if (!ended) return;
    activeCall = null;
    emit();

    const detail: CallEndedDetail = {
        sessionId: ended.sessionId,
        characterId: ended.characterId,
        kind: ended.kind,
        startedAt: ended.startedAt,
        durationSeconds: Math.max(0, Math.floor((Date.now() - ended.startedAt) / 1000)),
    };
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent<CallEndedDetail>(CHAT_CALL_ENDED_EVENT, { detail }));
    }
}
