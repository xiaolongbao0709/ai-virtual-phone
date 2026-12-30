// 让某个角色按自己的人设说一段话（推歌、晚安、群聊一起听共用）
import { simpleLLMCall } from "./api-helpers";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "./settings-storage";
import { createOrGetSession, loadChatMessages } from "./chat-storage";
import type { Character } from "./character-types";

export async function askCharacter(character: Character, instruction: string, input: string, image?: string): Promise<string> {
    const slot = resolveBinding(loadBindingConfig(), character.id, "chat");
    const apiConfig = loadApiConfigs().find(c => c.id === slot.apiConfigId);
    if (!apiConfig) throw new Error(`${character.name}还没有绑定 API 配置`);
    const result = await simpleLLMCall(apiConfig, [
        { role: "system", content: `你是「${character.name}」。\n${character.persona || ""}\n${character.personality || ""}\n${instruction}` },
        { role: "user", content: (image ? [{ type: "text" as const, text: input }, { type: "image_url" as const, image_url: { url: image } }] : input) as string },
    ], { temperature: 0.9, max_tokens: 8192 });
    const text = result.content?.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/g, "").trim();
    if (result.error || !text) throw new Error(result.error || "模型返回了空内容");
    return text;
}

/** 最近的私聊内容，让推歌和晚安接得上话 */
export function recentChat(characterId: string): string {
    return loadChatMessages(createOrGetSession(characterId).id, 12)
        .filter(m => m.content && m.role !== "system")
        .map(m => `${m.role === "user" ? "对方" : "你"}：${m.content.slice(0, 200)}`)
        .join("\n") || "（还没有聊过）";
}
