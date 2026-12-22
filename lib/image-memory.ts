// 用户发的照片：按所选精度识图，描述存在消息上，记忆库和长期总结都用它
import { loadChatMessages, loadChatSessions, updateMessageMediaData, type ChatMessage } from "./chat-storage";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "./settings-storage";
import { loadMemoryConfig } from "./memory-storage";
import { resolveVisionConfig } from "./chat-vision";
import { isMediaStoreRef, loadMediaBlob } from "./media-cache-storage";
import type { ApiConfig } from "./settings-types";
import type { VisionPrecision } from "./memory-types";

export const VISION_PRECISION: Record<Exclude<VisionPrecision, "off">, { label: string; side: number; quality: number; detail: "low" | "auto" | "high"; prompt: string }> = {
    low: { label: "省流", side: 512, quality: 0.72, detail: "low", prompt: "用中文客观描述这张图片的主体和场景，80字以内。只输出描述。" },
    standard: { label: "标准", side: 1024, quality: 0.82, detail: "auto", prompt: "用中文客观描述这张图片的主体、外观、颜色、场景和图中文字，200字以内。只输出描述。" },
    high: { label: "高精度", side: 2048, quality: 0.92, detail: "high", prompt: "用中文仔细、客观地描述这张图片，500字以内：主体是什么；人物的穿着、动作和表情；物品的颜色、材质、数量和品牌标志；场景、时间和光线；图中的文字尽量逐字抄录。看不清的地方直接说看不清，不要猜测，不要认人名。只输出描述。" },
};

export const visionPrecision = (): VisionPrecision => loadMemoryConfig().visionPrecision ?? "high";

export const isUserPhoto = (m: ChatMessage): boolean => m.role === "user" && !m.isRetracted && !!m.mediaUrl
    && (m.mediaType === "image" || (m.mediaType === "media_file" && m.mediaData?.fileType === "image"));

/** 优先用单独的识图 API，没有就用该角色聊天模型（需开启图像识别） */
export function resolveDescriberConfig(characterId: string): ApiConfig | null {
    const vision = resolveVisionConfig();
    if (vision) return vision;
    const id = resolveBinding(loadBindingConfig(), characterId, "chat").apiConfigId;
    const chat = loadApiConfigs().find(c => c.id === id);
    return chat?.enableImageRecognition ? chat : null;
}

// 按精度缩放；远程链接原样交给接口
async function prepare(ref: string, side: number, quality: number): Promise<string | null> {
    let blob: Blob | undefined;
    if (isMediaStoreRef(ref)) blob = (await loadMediaBlob(ref))?.blob;
    else if (ref.startsWith("data:")) blob = await (await fetch(ref)).blob();
    else return ref;
    if (!blob) return null;
    const img = await createImageBitmap(blob);
    const k = Math.min(1, side / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * k));
    canvas.height = Math.max(1, Math.round(img.height * k));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", quality);
}

const inFlight = new Map<string, Promise<string>>();

/** 识别一条照片消息并存下描述；已识别过直接返回，关闭或失败返回空串 */
export function describePhoto(message: ChatMessage, characterId: string): Promise<string> {
    if (message.mediaData?.visionDesc) return Promise.resolve(message.mediaData.visionDesc);
    const precision = visionPrecision();
    if (precision === "off" || !isUserPhoto(message)) return Promise.resolve("");
    const running = inFlight.get(message.id);
    if (running) return running;
    const task = (async () => {
        try {
            const stored = loadChatMessages(message.sessionId).find(m => m.id === message.id);
            if (!stored) return "";
            if (stored.mediaData?.visionDesc) return stored.mediaData.visionDesc;
            const config = resolveDescriberConfig(characterId);
            if (!config) return "";
            const level = VISION_PRECISION[precision];
            const url = await prepare(message.mediaUrl!, level.side, level.quality);
            if (!url) return "";
            const { sendLLMRequest } = await import("./chat-engine");
            const desc = (await sendLLMRequest(config, null, [{ role: "user", content: [
                { type: "text", text: level.prompt },
                { type: "image_url", image_url: { url, detail: level.detail } },
            ] }], [])).trim();
            if (desc) {
                const latest = loadChatMessages(message.sessionId).find(m => m.id === message.id);
                if (latest) updateMessageMediaData(message.id, { ...latest.mediaData, visionDesc: desc });
            }
            return desc;
        } catch (e) {
            console.warn("[image-memory] 识图失败", e);
            return "";
        } finally {
            inFlight.delete(message.id);
        }
    })();
    inFlight.set(message.id, task);
    return task;
}

/** 补识别某个角色还没有描述的照片（从新到旧，逐张） */
export async function describePendingPhotos(characterId: string, options?: { afterTimestamp?: string; limit?: number }) {
    const result = { done: 0, failed: 0, remaining: 0 };
    if (visionPrecision() === "off") return result;
    const pending = loadChatSessions()
        .filter(s => s.isGroup ? s.participantIds?.includes(characterId) : s.contactId === characterId)
        .flatMap(s => loadChatMessages(s.id))
        .filter(m => isUserPhoto(m) && !m.mediaData?.visionDesc && (!options?.afterTimestamp || m.createdAt > options.afterTimestamp))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const batch = pending.slice(0, options?.limit ?? 20);
    for (const m of batch) {
        if (await describePhoto(m, characterId)) result.done++;
        else result.failed++;
    }
    result.remaining = pending.length - batch.length;
    return result;
}
