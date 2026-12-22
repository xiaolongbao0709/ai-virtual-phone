// 让角色看到当前的聊天背景：每次生成回复时临时附加到请求里，不写入聊天记录。
// 更换背景后下一轮自动用新图，移除后不再附加。
import { loadChatSessions, type ChatSession } from "./chat-storage";
import { getChatImageFromIndexedDB } from "./chat-asset-storage";
import { isMediaStoreRef } from "./media-cache-storage";
import { kvGet, kvSet } from "./kv-db";
import type { LLMMessage } from "./llm-prompt-assembler";

const NOTE = "（系统记录，不是用户发来的新消息）这是当前聊天界面的背景图，你能看到它。仅在话题相关时自然提及。";

export async function appendChatBackgroundContext(
    messages: LLMMessage[],
    options: {
        session: ChatSession;
        appTags?: string[];
        /** 聊天模型本身支持看图 */
        enableVision: boolean;
        /** 压缩 / 处理成可发给接口的图片 */
        prepareImage: (ref: string) => Promise<string | null>;
        /** 配置了单独的识图 API 时传入：先转成文字描述 */
        describe?: (messages: LLMMessage[]) => Promise<string>;
    },
): Promise<void> {
    // 线下和通话场景看不到聊天界面
    if (options.appTags?.some(tag => tag === "offline" || tag === "voice" || tag === "video")) return;
    if (!options.enableVision && !options.describe) return;

    const session = loadChatSessions().find(s => s.id === options.session.id) ?? options.session;
    const ref = session.backgroundImage;
    if (!ref) return;

    try {
        const source = ref.startsWith("data:") || ref.startsWith("http") || isMediaStoreRef(ref) ? ref : await getChatImageFromIndexedDB(ref);
        if (!source) return;

        let content: LLMMessage["content"];
        if (options.describe) {
            const key = `chat-bg-desc:${ref.startsWith("data:") ? `${ref.length}:${ref.slice(-64)}` : ref}`;
            let desc = kvGet(key);
            if (!desc) {
                const url = await options.prepareImage(source);
                if (!url) return;
                desc = (await options.describe([{
                    role: "user",
                    content: [
                        { type: "text", text: "用中文客观描述这张图片的主体、外观、颜色、风格和图中文字，150字以内。只输出描述。" },
                        { type: "image_url", image_url: { url, detail: "low" } },
                    ],
                }])).trim();
                if (!desc) return;
                kvSet(key, desc);
            }
            content = `（系统记录）当前聊天界面的背景图内容：${desc}。仅在话题相关时自然提及。`;
        } else {
            const url = await options.prepareImage(source);
            if (!url) return;
            content = [
                { type: "text", text: NOTE },
                { type: "image_url", image_url: { url, detail: "low" } },
            ];
        }

        // 放在开头的系统设定之后，避免被当成最新一句话来回复
        const index = messages.findIndex(m => m.role !== "system");
        messages.splice(index === -1 ? messages.length : index, 0, { role: "user", content });
    } catch (err) {
        console.warn("[chat-background] 背景图读取失败", err);
    }
}
