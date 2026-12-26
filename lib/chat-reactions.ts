// 表情回应 / 附加贴纸：让 AI 看得到，也能回给用户
import type { ChatMessage } from "./chat-storage";

export const REACTION_EVENT = "chat-reaction-applied";

export const REACTION_PROMPT = [
    "【消息表情回应】你可以对用户最近一条消息做表情回应或贴贴纸，像真人用 iMessage 一样，偶尔使用即可。",
    "表情回应格式（单独一行）：[表情回应:❤️]",
    "贴纸格式（单独一行，只能用你可用的表情包名）：[贴纸回应:表情包名]",
    "看到用户对消息做了回应或贴了贴纸时，可按角色性格自然地接话，也可以不提。",
].join("\n");

/** 写给模型看的回应说明；没有回应时返回空串 */
export function describeReactions(m: ChatMessage, userName: string): string {
    const lines: string[] = [];
    if (m.reaction) lines.push(`${userName}对上面这条消息做了表情回应：${m.reaction}`);
    if (m.attachedSticker) lines.push(`${userName}在上面这条消息上贴了贴纸「${m.attachedSticker.name}」`);
    if (m.aiReaction) lines.push(`角色已对上面这条消息做了表情回应：${m.aiReaction}`);
    if (m.aiSticker) lines.push(`角色已在上面这条消息上贴了贴纸「${m.aiSticker.name}」`);
    return lines.join("\n");
}

export function extractReactions(content: string) {
    let reaction: string | undefined;
    let sticker: string | undefined;
    const rest = content
        .replace(/\[表情回应[:：]\s*([^\]]{1,16})\]/g, (_, v: string) => { reaction = v.trim(); return ""; })
        .replace(/\[贴纸回应[:：]\s*([^\]]+)\]/g, (_, v: string) => { sticker = v.trim(); return ""; });
    return { content: reaction || sticker ? rest.trim() : content, reaction, sticker };
}
