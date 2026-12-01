"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
    DEFAULT_CALL_AUTO_CHAT_CONFIG,
    loadCallAutoChatConfig,
    saveCallAutoChatConfig,
    type CallAutoChatConfig,
} from "@/lib/call-auto-chat";

/**
 * 自动搭话运行时（docs/call-feature-porting-guide.md 坑 17）
 *
 * 规矩：
 * - 随机间隔 [min, max]，不是固定节拍；
 * - 条数上限（0 = 不限），防止角色狂说；
 * - 空转退避：这轮没说出内容，下次等待翻倍，最多 4×；
 * - 用户一开口就清零重算（调用 notifyUserSpoke）；
 * - 只在空闲态起计时，忙的时候不插话；
 * - 小窗是否继续由配置决定（与既有「小窗即冻结」行为保持一致，默认暂停）。
 *
 * 刻意不碰任何通话屏内部逻辑：调用方只要在进入 IDLE 时让它能跑、
 * 在用户说话时 notifyUserSpoke()、在一轮结束时 notifyTurnResult(有没有内容) 即可。
 */

/** 空转退避的等待倍率上限 */
const MAX_BACKOFF_MULTIPLIER = 4;

type UseCallAutoChatOptions = {
    /** 当前通话状态字符串 */
    callState: string;
    idleState?: string;
    /** 通话是否处于缩成小窗的状态 */
    minimized?: boolean;
    /** 触发一次「让对方主动开口」（就是不带用户输入跑一轮对话） */
    trigger: () => void;
};

type UseCallAutoChatResult = {
    config: CallAutoChatConfig;
    /** 本次通话已经主动开口的条数 */
    spokenCount: number;
    /** 开关（写回 kv-db） */
    setEnabled: (enabled: boolean) => void;
    /** 用户这一轮说了话：等待重新按随机间隔算，退避倍率归 1 */
    notifyUserSpoke: () => void;
    /** 一轮结束：这轮有没有说出内容，没内容就退避 */
    notifyTurnResult: (hadContent: boolean) => void;
};

function randomBetween(min: number, max: number): number {
    const lo = Math.max(1, Math.min(min, max));
    const hi = Math.max(lo, max);
    return lo + Math.random() * (hi - lo);
}

export function useCallAutoChat({
    callState,
    idleState = "IDLE",
    minimized = false,
    trigger,
}: UseCallAutoChatOptions): UseCallAutoChatResult {
    const [config, setConfig] = useState<CallAutoChatConfig>(() => {
        if (typeof window === "undefined") return { ...DEFAULT_CALL_AUTO_CHAT_CONFIG };
        return loadCallAutoChatConfig();
    });
    const [spokenCount, setSpokenCount] = useState(0);

    // 回调与配置放 ref：定时器回调不能拿旧闭包（坑 7）
    const triggerRef = useRef(trigger);
    const configRef = useRef(config);
    const backoffRef = useRef(1);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    // 本次通话内已开口条数：用 ref 让定时器回调读到最新值
    const spokenRef = useRef(0);

    useEffect(() => { triggerRef.current = trigger; }, [trigger]);
    useEffect(() => { configRef.current = config; }, [config]);

    const clearTimer = useCallback(() => {
        if (timerRef.current) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
        }
    }, []);

    const setEnabled = useCallback((enabled: boolean) => {
        setConfig(prev => {
            const next = saveCallAutoChatConfig({ ...prev, enabled });
            configRef.current = next;
            return next;
        });
    }, []);

    const notifyUserSpoke = useCallback(() => {
        // 用户一开口：退避归零、条数继续累计（上限是「本次通话」的语义）
        backoffRef.current = 1;
        clearTimer();
    }, [clearTimer]);

    const notifyTurnResult = useCallback((hadContent: boolean) => {
        if (hadContent) {
            backoffRef.current = 1;
            return;
        }
        backoffRef.current = Math.min(MAX_BACKOFF_MULTIPLIER, backoffRef.current * 2);
    }, []);

    // 排下一轮：只有空闲、且没有被小窗暂停、且没到条数上限时才排
    useEffect(() => {
        const active = config.enabled
            && callState === idleState
            && (!minimized || config.continueWhenMinimized)
            && (config.maxTurns <= 0 || spokenRef.current < config.maxTurns);

        if (!active) {
            clearTimer();
            return;
        }
        // 已经有计时器在等就不重排（否则每次 callState 抖动都会重置等待时间，永远等不到）
        if (timerRef.current) return;

        const base = randomBetween(config.minSeconds, config.maxSeconds);
        const waitMs = base * backoffRef.current * 1000;

        timerRef.current = setTimeout(() => {
            timerRef.current = null;
            // 触发前再校验一次：等待期间用户可能开了口、挂了电话或关了开关
            const current = configRef.current;
            if (!current.enabled) return;
            spokenRef.current += 1;
            setSpokenCount(spokenRef.current);
            triggerRef.current();
        }, waitMs);

        return clearTimer;
    }, [clearTimer, callState, idleState, minimized, config]);

    // 挂断时清计时器（callState 离开 idle 已经会清，这里兜住组件卸载）
    useEffect(() => clearTimer, [clearTimer]);

    return { config, spokenCount, setEnabled, notifyUserSpoke, notifyTurnResult };
}
