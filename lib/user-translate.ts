// 长按翻译自己发出的气泡
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { simpleLLMCall } from "./api-helpers";

export const USER_TRANSLATE_LANGS = ["英语", "日语", "韩语", "法语", "中文"];
export const loadUserTranslateLang = () => localStorage.getItem("user-translate-lang") || "英语";

export async function translateUserText(text: string, lang: string): Promise<{ content?: string; error?: string }> {
    const api = resolveAuxiliaryApiConfig("reasoningTranslateApiConfigId");
    if (!api) return { error: "请先在设置 → 绑定配置里设置翻译 API 或全局默认 API" };
    try {
        const result = await simpleLLMCall(api, [{ role: "user", content: `把下面的聊天消息翻译成${lang}，保持口语语气，只输出译文：\n${text}` }], { temperature: 0.2, signal: AbortSignal.timeout(90_000) });
        return result.content?.trim() ? { content: result.content.trim() } : { error: result.error || "翻译失败" };
    } catch {
        return { error: "翻译失败，请重试" };
    }
}
