// 单个会话的外观与回复偏好
export const CHAT_PREFS_EVENT = "chat-prefs-updated";
export type ChatPrefs = { autoReply?: boolean; quoteTranslate?: boolean; preset?: string; meColor?: string; themColor?: string; meTextColor?: string; themTextColor?: string; timeColor?: string; opacity?: number; skin?: "classic" | "glass" | "wechat" | "ios16" | "pickup" | "ios6" | "x" | "paper" | "off"; paperStatus?: string; paperTitle?: string; paperStatusAuto?: boolean };

export function getChatPrefs(sessionId?: string): ChatPrefs {
    try {
        const prefs: ChatPrefs = JSON.parse(localStorage.getItem(`chat-prefs:${sessionId}`) || "{}");
        // “捡手机”原来放在美化预设里，现在是聊天室美化的一项
        if (prefs.preset === "pickup") {
            delete prefs.preset;
            if (!prefs.skin || prefs.skin === "classic") prefs.skin = "pickup";
        }
        return prefs;
    } catch { return {}; }
}
export function setChatPrefs(sessionId: string, patch: ChatPrefs): ChatPrefs {
    const next = { ...getChatPrefs(sessionId), ...patch };
    try { localStorage.setItem(`chat-prefs:${sessionId}`, JSON.stringify(next)); } catch {}
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(CHAT_PREFS_EVENT, { detail: sessionId }));
    return next;
}
