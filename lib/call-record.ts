// 通话回听：把每一句的声音存进媒体缓存，引用记在对应的聊天消息上（清理、备份都跟着消息走）
import { storeMediaBlob } from "./media-cache-storage";
import { appendCallAudio } from "./chat-storage";

export async function saveCallAudio(messageId: string | undefined, blob: Blob): Promise<void> {
    if (!messageId) return;
    try {
        appendCallAudio(messageId, await storeMediaBlob(blob, blob.type || "audio/mpeg", "audio"));
    } catch (e) {
        console.warn("[call-record] 通话声音保存失败", e);
    }
}
