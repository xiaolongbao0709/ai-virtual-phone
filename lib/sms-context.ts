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
    delay: boolean;        // 按日程决定多久回
    sendPhoto: boolean;    // 允许角色发照片（走生图接口）
    morning: string;       // 早安时间 HH:MM，空为关
    night: string;         // 晚安时间
    birthday: string;      // 我的生日 YYYY-MM-DD
    anniversary: string;   // 纪念日
};

export const DEFAULT_SMS_SETTINGS: SmsSettings = { useMemory: true, chatLog: 12, context: 30, autoSummarize: true, every: 10, shareToChat: 10, delay: false, sendPhoto: false, morning: "", night: "", birthday: "", anniversary: "" };

// 某个角色的全部短信，不含撤回和匿名的
export function loadSmsMessages(characterId: string): { id: string; me: boolean; text: string; at: number; imageDesc?: string }[] {
    try {
        const thread = JSON.parse(kvGet(SMS_STORE_KEY) || "{}")[characterId];
        return (thread?.messages ?? []).filter((m: { retracted?: boolean; anon?: boolean }) => !m.retracted && !m.anon);
    } catch {
        return [];
    }
}

export function recentSmsForChat(characterId: string, characterName: string, userName: string): string {
    try {
        const thread = JSON.parse(kvGet(SMS_STORE_KEY) || "{}")[characterId];
        const count = thread?.settings?.shareToChat ?? DEFAULT_SMS_SETTINGS.shareToChat;
        if (!count) return "";
        const lines = (thread?.messages ?? [])
            .filter((m: { retracted?: boolean; anon?: boolean }) => !m.retracted && !m.anon)
            .slice(-count)
            .map((m: { me: boolean; text: string; at: number }) => `[${new Date(m.at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}] ${m.me ? userName : characterName}：${m.text.slice(0, 200)}`);
        return lines.length ? `${userName}和${characterName}最近的手机短信（和当前聊天是两个渠道，但你都记得）：\n${lines.join("\n")}` : "";
    } catch {
        return "";
    }
}
