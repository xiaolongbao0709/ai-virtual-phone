// lib/link-media.ts
// 浏览器端处理帖子媒体：下载图片、视频抽帧、视频声音转文字。
import { determineBaseUrl, isNativeAnthropicApi, isNativeGoogleApi } from "./api-helpers";
import type { ApiConfig } from "./settings-types";

export async function downloadMedia(url: string): Promise<Blob> {
    const res = await fetch(`/api/link-preview?media=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`媒体下载失败 ${res.status}`);
    return res.blob();
}

export const toDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
});

const once = (video: HTMLVideoElement, event: string) => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("视频解码超时")), 10_000);
    video.addEventListener(event, () => { clearTimeout(timer); resolve(); }, { once: true });
    video.addEventListener("error", () => { clearTimeout(timer); reject(new Error("这个视频浏览器解不开")); }, { once: true });
});

/** 缩小图片再发给模型，多张一起发时请求不会过大；缩不了就原样发 */
export async function shrinkImage(blob: Blob, maxSide = 1536): Promise<string> {
    try {
        const bitmap = await createImageBitmap(blob);
        const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(bitmap.width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        const context = canvas.getContext("2d")!;
        context.fillStyle = "#fff"; // 透明底的图转 JPEG 会变黑
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        return canvas.toDataURL("image/jpeg", 0.82);
    } catch { return toDataUrl(blob); }
}

/** 在时间轴上均匀抽几帧 */
export async function extractFrames(blob: Blob, count = 6): Promise<{ time: number; url: string }[]> {
    const video = document.createElement("video");
    const src = URL.createObjectURL(blob.type.startsWith("video/") ? blob : new Blob([blob], { type: "video/mp4" }));
    try {
        video.muted = true;
        video.playsInline = true;
        video.preload = "auto";
        const ready = once(video, "loadeddata");
        video.src = src;
        video.load();
        await ready;
        const { duration, videoWidth, videoHeight } = video;
        if (!Number.isFinite(duration) || !videoWidth) throw new Error("读不到视频画面");
        const scale = Math.min(1, 768 / Math.max(videoWidth, videoHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(videoWidth * scale);
        canvas.height = Math.round(videoHeight * scale);
        const frames: { time: number; url: string }[] = [];
        for (let i = 0; i < count; i++) {
            const time = duration * (i + 0.5) / count;
            const seeked = once(video, "seeked");
            video.currentTime = time;
            await seeked;
            canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
            frames.push({ time, url: canvas.toDataURL("image/jpeg", 0.75) });
        }
        return frames;
    } finally {
        video.removeAttribute("src");
        video.load();
        URL.revokeObjectURL(src);
    }
}

/** 用 OpenAI 兼容的语音转写接口听视频里的话；接口不支持就返回 null */
export async function transcribe(video: Blob, configs: ApiConfig[]): Promise<string | null> {
    if (video.size > 25_000_000) return null;
    for (const config of configs) {
        if (isNativeGoogleApi(config) || isNativeAnthropicApi(config)) continue;
        const base = determineBaseUrl(config).replace(/\/chat\/completions$/, "").replace(/\/$/, "");
        if (!base) continue;
        const body = new FormData();
        body.append("file", video, "video.mp4");
        body.append("model", config.provider === "SiliconFlow" ? "FunAudioLLM/SenseVoiceSmall" : config.provider === "Groq" ? "whisper-large-v3" : "whisper-1");
        try {
            const res = await fetch(`${base}/audio/transcriptions`, { method: "POST", headers: { Authorization: `Bearer ${config.apiKey}` }, body, signal: AbortSignal.timeout(45_000) });
            const text = res.ok ? (await res.json()).text : null;
            if (typeof text === "string" && text.trim()) return text.trim().slice(0, 3000);
        } catch (e) { console.warn("[chat-link] 语音转写失败", e); }
    }
    return null;
}
