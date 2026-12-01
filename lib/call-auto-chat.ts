// lib/call-auto-chat.ts
//
// 自动搭话配置（docs/call-feature-porting-guide.md 坑 17 / always-on 支柱 C）
//
// 「没人说话就让角色主动开口」最容易变成烧 token 机器。四条约束一条都不能省：
//   1. 随机间隔 [min, max] —— 固定节拍像定时器，真人是忽快忽慢的；
//   2. 条数上限 —— 本次通话最多说 N 条，0 = 不限；
//   3. 空转退避 —— 角色这轮没说内容，下次等待翻倍，上限 4×；
//   4. 用户一开口就清零重算。
//
// 默认关闭：这是会花用户 API 额度的功能，必须由用户显式打开。

import { kvGet, kvSet } from "./kv-db";

export const CALL_AUTO_CHAT_KEY = "call-auto-chat-config";

export type CallAutoChatConfig = {
    /** 总开关，默认关 */
    enabled: boolean;
    /** 随机间隔下限（秒） */
    minSeconds: number;
    /** 随机间隔上限（秒） */
    maxSeconds: number;
    /** 本次通话最多主动开口条数，0 = 不限 */
    maxTurns: number;
    /** 缩成小窗时是否继续自动搭话 */
    continueWhenMinimized: boolean;
};

export const DEFAULT_CALL_AUTO_CHAT_CONFIG: CallAutoChatConfig = {
    enabled: false,
    minSeconds: 45,
    maxSeconds: 120,
    maxTurns: 20,
    // 与当前通话屏「小窗即冻结（停识别、断播放）」的既有行为保持一致。
    // 想让挂着也一直聊，把它改成 true 并同步放开小窗的冻结逻辑。
    continueWhenMinimized: false,
};

const MIN_SECONDS_FLOOR = 10;
const MAX_SECONDS_CEIL = 600;

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(min, Math.min(max, Math.floor(parsed)));
}

export function normalizeCallAutoChatConfig(raw: unknown): CallAutoChatConfig {
    if (!raw || typeof raw !== "object") return { ...DEFAULT_CALL_AUTO_CHAT_CONFIG };
    const input = raw as Partial<CallAutoChatConfig>;
    const minSeconds = clampNumber(input.minSeconds, DEFAULT_CALL_AUTO_CHAT_CONFIG.minSeconds, MIN_SECONDS_FLOOR, MAX_SECONDS_CEIL);
    const maxSeconds = Math.max(
        minSeconds + 5,
        clampNumber(input.maxSeconds, DEFAULT_CALL_AUTO_CHAT_CONFIG.maxSeconds, MIN_SECONDS_FLOOR + 5, MAX_SECONDS_CEIL),
    );
    return {
        enabled: input.enabled === true,
        minSeconds,
        maxSeconds,
        maxTurns: clampNumber(input.maxTurns, DEFAULT_CALL_AUTO_CHAT_CONFIG.maxTurns, 0, 200),
        continueWhenMinimized: input.continueWhenMinimized === true,
    };
}

export function loadCallAutoChatConfig(): CallAutoChatConfig {
    try {
        const raw = kvGet(CALL_AUTO_CHAT_KEY);
        if (!raw) return { ...DEFAULT_CALL_AUTO_CHAT_CONFIG };
        return normalizeCallAutoChatConfig(JSON.parse(raw));
    } catch {
        return { ...DEFAULT_CALL_AUTO_CHAT_CONFIG };
    }
}

export function saveCallAutoChatConfig(config: CallAutoChatConfig): CallAutoChatConfig {
    const normalized = normalizeCallAutoChatConfig(config);
    try {
        kvSet(CALL_AUTO_CHAT_KEY, JSON.stringify(normalized));
    } catch {
        // 存储写失败不该影响通话本身
    }
    return normalized;
}
