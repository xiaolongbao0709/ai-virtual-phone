// 让角色给当前歌曲写一条短评（草稿），由用户确认后用自己的网易云账号发出
import { simpleLLMCall } from "./api-helpers";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "./settings-storage";
import type { Character } from "./character-types";

/** 网易云评论输入框上限 */
const MAX_LENGTH = 140;

export async function generateSongComment(character: Character, title: string, artist: string, lyrics = ""): Promise<string> {
    const slot = resolveBinding(loadBindingConfig(), character.id, "chat");
    const apiConfig = loadApiConfigs().find(c => c.id === slot.apiConfigId);
    if (!apiConfig) throw new Error("这个角色还没有绑定 API 配置");
    const excerpt = lyrics.replace(/\[[^\]]*\]/g, "").split("\n").map(l => l.trim()).filter(Boolean).slice(0, 30).join("\n");

    const result = await simpleLLMCall(apiConfig, [
        {
            role: "system",
            content: `你是「${character.name}」。\n${character.persona || ""}\n${character.personality || ""}\n`
                + "请用你自己的口吻给一首歌写一条公开评论，60 字以内。评论所有人可见，不要写出对方的姓名、隐私或你们的私密经历，不要引用歌词原文。只输出评论正文，不要署名和引号。",
        },
        { role: "user", content: `歌曲：《${title}》- ${artist}${excerpt ? `\n歌词（仅供理解）：\n${excerpt}` : ""}` },
    ], { temperature: 0.9, max_tokens: 8192 });

    const text = result.content?.trim();
    if (result.error || !text) throw new Error(result.error || "模型返回了空内容，请重试");
    const signature = ` ——${character.name}`;
    return text.slice(0, MAX_LENGTH - signature.length) + signature;
}
