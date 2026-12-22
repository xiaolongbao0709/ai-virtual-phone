// 短信记忆设置，以及给聊天室用的最近短信
import { kvGet } from "./kv-db";

export const SMS_STORE_KEY = "sms_threads_v1";

export type SmsSettings = {
    useMemory: boolean;    // 回短信时带入核心记忆和长期记忆
    chatLog: number;       // 回短信时带入聊天软件最近几条对话，0 为不带
    context: number;       // 回短信时带入最近几条短信
    autoSummarize: boolean; // 短信自动总结进记忆库
    every: number;         // 攒够几条总结一次
    shareToChat: number;   // 聊天室回复时带入最近几条短信，0 为不带
};

export const DEFAULT_SMS_SETTINGS: SmsSettings = { useMemory: true, chatLog: 12, context: 30, autoSummarize: true, every: 10, shareToChat: 10 };

export function recentSmsForChat(characterId: string, characterName: string, userName: string): string {
    try {
        const thread = JSON.parse(kvGet(SMS_STORE_KEY) || "{}")[characterId];
        const count = thread?.settings?.shareToChat ?? DEFAULT_SMS_SETTINGS.shareToChat;
        if (!count) return "";
        const lines = (thread?.messages ?? [])
            .filter((m: { retracted?: boolean }) => !m.retracted)
            .slice(-count)
            .map((m: { me: boolean; text: string; at: number }) => `[${new Date(m.at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}] ${m.me ? userName : characterName}：${m.text.slice(0, 200)}`);
        return lines.length ? `${userName}和${characterName}最近的手机短信（和当前聊天是两个渠道，但你都记得）：\n${lines.join("\n")}` : "";
    } catch {
        return "";
    }
}
