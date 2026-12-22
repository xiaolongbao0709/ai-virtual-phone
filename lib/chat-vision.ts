// 单独的识图 API：先把图片转成文字描述，再交给聊天模型
import { loadApiConfigs, loadBindingConfig } from "./settings-storage";
import { kvGet, kvSet } from "./kv-db";
import { loadChatSessions } from "./chat-storage";
import type { ApiConfig } from "./settings-types";
import type { ChatMessage } from "./chat-storage";
import type { LLMMessage } from "./llm-prompt-assembler";

export function resolveVisionConfig(): ApiConfig | null {
    const id = loadBindingConfig().visionApiConfigId;
    const found = id ? loadApiConfigs().find(c => c.id === id) : undefined;
    return found ? { ...found, enableImageRecognition: true } : null;
}

/** 原地把用户的图片消息改成文字描述（传入的必须是副本） */
export async function describeUserImages(
    history: ChatMessage[],
    resolveImage: (ref: string) => Promise<string | null>,
    ask: (messages: LLMMessage[]) => Promise<string>,
): Promise<void> {
    for (const m of history) {
        const isImage = m.mediaType === "image"
            || (m.mediaType === "media_file" && m.mediaData?.fileType === "image");
        if (m.role !== "user" || !isImage || !m.mediaUrl) continue;
        const key = `chat-vision-desc:${m.id}`;
        // 记忆识图开着时复用同一份描述，避免一张图识别两次
        let desc = m.mediaData?.visionDesc || kvGet(key);
        if (!desc && !m.id.startsWith("video-frame-")) {
            const { describePhoto } = await import("./image-memory");
            const session = loadChatSessions().find(s => s.id === m.sessionId);
            const characterId = session?.isGroup ? session.participantIds?.[0] : session?.contactId;
            if (characterId) desc = await describePhoto(m, characterId);
        }
        if (!desc) {
            try {
                const url = await resolveImage(m.mediaUrl);
                if (!url) continue;
                desc = (await ask([{
                    role: "user",
                    content: [
                        { type: "text", text: "用中文客观描述这张图片的主体、外观、颜色、风格和图中文字，150字以内。只输出描述。" },
                        { type: "image_url", image_url: { url, detail: "low" } },
                    ],
                }])).trim();
                if (desc) kvSet(key, desc);
            } catch (err) {
                console.warn("[chat-vision] 识图失败", err);
            }
        }
        m.content = `[发来一张图片：${desc || "识图失败，看不到内容"}]`;
        m.mediaType = undefined;
        m.mediaUrl = undefined;
    }
}
