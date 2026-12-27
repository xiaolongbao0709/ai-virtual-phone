// 让绑定的角色在私聊里主动发起锁机。单独成文件，避免和 chat-storage 循环引用
import { kvGet, kvSet } from "./kv-db";

export const LOCK_REQUEST_EVENT = "app-lock-request";
export type TaLockSetting = { sessionId: string; maxMinutes: number };

const KEY = "app-lock-ta-v1";
const RELEASED_KEY = "app-lock-released-v1";
export const getTaLock = (): TaLockSetting => JSON.parse(kvGet(KEY) || '{"sessionId":"","maxMinutes":30}');
export const setTaLock = (setting: TaLockSetting) => kvSet(KEY, JSON.stringify(setting));
/** 提前解除后一段时间内不再接受 TA 的锁机，避免刚解开又被锁 */
export const markReleased = () => kvSet(RELEASED_KEY, String(Date.now()));

const inApk = () => typeof window !== "undefined"
    && (window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.() === true;
const allowed = (sessionId?: string) => inApk() && !!sessionId && getTaLock().sessionId === sessionId;

export function lockPrompt(sessionId?: string): string {
    if (!allowed(sessionId)) return "";
    return `【手机监督】对方允许你锁住 TA 手机上的部分应用。只有在确实合适时（TA 请你监督、答应了要专注或睡觉却还在玩等）才使用，不要频繁使用。格式（单独一行）：[锁机:分钟数]，最多 ${getTaLock().maxMinutes} 分钟。使用时同时用正常的话告诉 TA 原因。`;
}

export function takeLockDirective(content: string, sessionId: string, createdAt: string): string {
    if (!allowed(sessionId)) return content;
    let minutes = 0;
    const rest = content.replace(/\[锁机[:：]\s*(\d{1,4})\s*(?:分钟)?\]/g, (_, v: string) => { minutes = Number(v); return ""; });
    if (rest === content) return content;
    // 离线推送补进来的旧消息不再触发
    const fresh = Date.now() - new Date(createdAt).getTime() < 5 * 60_000;
    const released = Date.now() - Number(kvGet(RELEASED_KEY) || 0) < 30 * 60_000;
    if (fresh && !released && minutes > 0) {
        const detail = { sessionId, minutes: Math.min(minutes, getTaLock().maxMinutes) };
        setTimeout(() => window.dispatchEvent(new CustomEvent(LOCK_REQUEST_EVENT, { detail })), 0);
    }
    // 单独成行的指令拆成一条消息时，留一句提示，避免空气泡
    return rest.trim() || `（锁机 ${minutes} 分钟）`;
}
