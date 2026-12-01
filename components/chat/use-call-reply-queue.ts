"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * 通话中「消息排队补发」（docs/call-feature-porting-guide.md 坑 13 / always-on 支柱 D）
 *
 * 要解决的问题：通话屏的接收逻辑是「只在 IDLE 才跑对话轮」，
 * 角色说话或思考时用户发来的消息不会被处理，界面也不报错——用户以为发出去了。
 *
 * 本 hook 的规矩（四条一条不少）：
 * 1. 忙时入队，回到 IDLE 自动补发；
 * 2. 队列上限 5 条，超出拒收并让调用方【保留输入内容】——绝不吞用户打的字；
 * 3. 一次只补发一条：发出后调用方的 send 会把状态转 PROCESSING，
 *    effect 重跑发现非 IDLE 自然停手，不需要额外的锁；
 * 4. 挂断时 clear() 清空。
 *
 * 刻意不 import 任何 CallState 类型：三个通话屏各自定义了自己的 CallState 枚举，
 * 传字符串进来即可，避免把本 hook 绑死在某一份实现上（坑 16：三处要共用，别抄三份）。
 */

export const CALL_REPLY_QUEUE_LIMIT = 5;

export type EnqueueResult = "sent" | "queued" | "rejected";

type UseCallReplyQueueOptions = {
    /** 当前通话状态字符串；只有等于 idleState 时才允许发送 */
    callState: string;
    idleState?: string;
    /** 真正发话：内部会把状态推进到非 IDLE，从而天然节流 */
    send: (text: string) => void | Promise<void>;
    /** 队列上限，默认 5 */
    limit?: number;
};

type UseCallReplyQueueResult = {
    /** 还没发出去的条数（用于「对方说完就发 · 还有 N 条」和小窗角标） */
    pendingCount: number;
    /** 试着说一句：空闲则立刻发，忙则入队，队满返回 rejected */
    enqueue: (text: string) => EnqueueResult;
    /** 挂断 / 通话结束调用 */
    clear: () => void;
};

export function useCallReplyQueue({
    callState,
    idleState = "IDLE",
    send,
    limit = CALL_REPLY_QUEUE_LIMIT,
}: UseCallReplyQueueOptions): UseCallReplyQueueResult {
    // 队列真值放 ref：effect 里要读最新值，避免闭包拿到旧的数组
    const queueRef = useRef<string[]>([]);
    const [pendingCount, setPendingCount] = useState(0);
    // send 每次渲染都可能是新函数，用 ref 转发（坑 7：别让它进 effect 依赖）
    const sendRef = useRef(send);
    // 防同一条被连发两次：发出后置位，状态离开 IDLE 时复位
    const flushingRef = useRef(false);

    useEffect(() => {
        sendRef.current = send;
    }, [send]);

    const syncCount = useCallback(() => {
        setPendingCount(queueRef.current.length);
    }, []);

    const enqueue = useCallback((text: string): EnqueueResult => {
        const value = text.trim();
        if (!value) return "rejected";
        // 空闲：不排队，直接发
        if (callState === idleState) {
            void sendRef.current(value);
            return "sent";
        }
        if (queueRef.current.length >= limit) return "rejected";
        queueRef.current = [...queueRef.current, value];
        syncCount();
        return "queued";
    }, [callState, idleState, limit, syncCount]);

    const clear = useCallback(() => {
        queueRef.current = [];
        flushingRef.current = false;
        syncCount();
    }, [syncCount]);

    // 回到 IDLE 就把队首送出去；送出后状态转非 IDLE，本 effect 重跑自然停手
    useEffect(() => {
        if (callState !== idleState) {
            flushingRef.current = false;
            return;
        }
        if (flushingRef.current) return;
        const next = queueRef.current[0];
        if (next === undefined) return;
        flushingRef.current = true;
        queueRef.current = queueRef.current.slice(1);
        syncCount();
        void sendRef.current(next);
    }, [callState, idleState, syncCount]);

    return { pendingCount, enqueue, clear };
}
