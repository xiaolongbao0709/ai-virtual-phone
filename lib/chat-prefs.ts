// 单个会话的外观与回复偏好
export type ChatPrefs = { autoReply?: boolean; quoteTranslate?: boolean; preset?: "classic" | "default"; meColor?: string; themColor?: string; opacity?: number };

export function getChatPrefs(sessionId?: string): ChatPrefs {
    try { return JSON.parse(localStorage.getItem(`chat-prefs:${sessionId}`) || "{}"); } catch { return {}; }
}
export function setChatPrefs(sessionId: string, patch: ChatPrefs): ChatPrefs {
    const next = { ...getChatPrefs(sessionId), ...patch };
    try { localStorage.setItem(`chat-prefs:${sessionId}`, JSON.stringify(next)); } catch {}
    return next;
}
