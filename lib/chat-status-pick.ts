// 角色自己更新简白顶部的在线状态（仅单聊，需在聊天设置里打开）
import { getChatPrefs, setChatPrefs } from "./chat-prefs";

const TAG = /[\[【]\s*在线状态\s*[:：]\s*([^\]】\n]*)[\]】]/g;

const enabled = (sessionId: string) => {
    const prefs = getChatPrefs(sessionId);
    return prefs.skin === "paper" && !!prefs.paperStatusAuto;
};

export function prepareStatusPick(sessionId: string): string | null {
    if (!enabled(sessionId)) return null;
    const current = getChatPrefs(sessionId).paperStatus || "ONLINE";
    return `聊天窗口顶部会显示你的在线状态，现在是「${current}」。当你正在做的事或心情变了，可以在回复末尾单独一行写 [在线状态:新状态]，不超过 12 个字。没有变化就不要写。`;
}

/** 处理回复里的状态标记：存下新状态，返回去掉标记的文本 */
export function applyStatusPick(sessionId: string, text: string): string {
    if (!enabled(sessionId)) return text;
    let next = "";
    const cleaned = text.replace(TAG, (_, value: string) => { next = value.trim().slice(0, 20) || next; return ""; });
    if (cleaned === text) return text;
    if (next) setChatPrefs(sessionId, { paperStatus: next });
    return cleaned.trim();
}
