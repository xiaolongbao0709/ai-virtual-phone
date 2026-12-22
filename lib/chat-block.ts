// 拉黑：isBlacklisted = 用户拉黑角色；blockedByCharacter = 角色拉黑用户。
// 拉黑期间聊天停用，双方只能靠短信联系。
import { loadChatSessions, saveChatSessions, pushChatMessage } from "./chat-storage";

export const BLOCK_TAG = "[拉黑对方]";
export const UNBLOCK_TAG = "[解除拉黑]";
export const BLOCK_HINT = `如果按照你的性格和当前剧情，你现在气到或决定要把对方拉黑，可以在回复末尾单独一行输出 ${BLOCK_TAG}。这是很重的举动，没有充分理由不要用。`;

export function getBlockState(sessionId: string) {
    const s = loadChatSessions().find(item => item.id === sessionId);
    const byUser = Boolean(s && !s.isGroup && s.isBlacklisted);
    const byCharacter = Boolean(s && !s.isGroup && s.blockedByCharacter);
    return { byUser, byCharacter, blocked: byUser || byCharacter };
}

/** 修改拉黑状态，并在聊天里插入系统提示 */
export function setBlock(sessionId: string, who: "user" | "character", value: boolean, notice: string) {
    const key = who === "user" ? "isBlacklisted" : "blockedByCharacter";
    saveChatSessions(loadChatSessions().map(s => s.id === sessionId ? { ...s, [key]: value } : s));
    pushChatMessage({ sessionId, role: "system", content: notice });
    window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId } }));
}
