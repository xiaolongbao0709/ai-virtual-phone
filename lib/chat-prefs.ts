// 单个会话的外观与回复偏好
export const CHAT_PREFS_EVENT = "chat-prefs-updated";
export type ChatPrefs = { autoReply?: boolean; quoteTranslate?: boolean; preset?: string; meColor?: string; themColor?: string; opacity?: number; paperStatus?: string; paperStatusAuto?: boolean; paperTitle?: string; paperFollow?: string; skin?: "classic" | "glass" | "wechat" | "paper" | "ios16" };

export function getChatPrefs(sessionId?: string): ChatPrefs {
    try { return JSON.parse(localStorage.getItem(`chat-prefs:${sessionId}`) || "{}"); } catch { return {}; }
}
export function setChatPrefs(sessionId: string, patch: ChatPrefs): ChatPrefs {
    const next = { ...getChatPrefs(sessionId), ...patch };
    try { localStorage.setItem(`chat-prefs:${sessionId}`, JSON.stringify(next)); } catch {}
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(CHAT_PREFS_EVENT, { detail: sessionId }));
    return next;
}
