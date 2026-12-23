// 让角色绑定的聊天模型实际看一遍图片/视频画面、听一遍声音，记下内容
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "./settings-storage";
import { buildProviderRequest, parseProviderResponse } from "./llm-provider-adapter";
import { fetchLlmPayload } from "./llm-http";
import { attachCallAudio, queueCallAudio } from "./call-audio";

type Image = { type: "image_url"; image_url: { url: string; detail: "low" } };

function shrink(source: CanvasImageSource, w: number, h: number): Image {
    const scale = Math.min(1, 768 / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas.getContext("2d")?.drawImage(source, 0, 0, canvas.width, canvas.height);
    return { type: "image_url", image_url: { url: canvas.toDataURL("image/jpeg", 0.7), detail: "low" } };
}

/** 单个视频最多抽这么多帧，避免请求过大、费用过高 */
const MAX_FRAMES = 60;

async function videoFrames(blob: Blob, interval: number): Promise<Image[]> {
    const video = document.createElement("video");
    const url = URL.createObjectURL(blob);
    const wait = (event: string) => new Promise<void>((ok, fail) => {
        const timer = setTimeout(() => fail(new Error("视频读取超时")), 15_000);
        video.addEventListener(event, () => { clearTimeout(timer); ok(); }, { once: true });
    });
    try {
        video.muted = true;
        video.preload = "auto";
        const ready = wait("loadeddata");
        video.src = url;
        await ready;
        const frames: Image[] = [];
        // 按间隔抽帧；超过上限时在整段里均匀抽
        const duration = Number.isFinite(video.duration) ? video.duration : 1;
        const count = Math.min(MAX_FRAMES, Math.max(3, Math.ceil(duration / interval)));
        for (let i = 0; i < count; i++) {
            const seeked = wait("seeked");
            video.currentTime = duration * (i + 0.5) / count;
            await seeked;
            frames.push(shrink(video, video.videoWidth, video.videoHeight));
        }
        return frames;
    } finally {
        URL.revokeObjectURL(url);
    }
}

export async function describeMedia(characterId: string, blob: Blob, interval = 1): Promise<string> {
    const slot = resolveBinding(loadBindingConfig(), characterId, "chat");
    const config = loadApiConfigs().find(c => c.id === slot.apiConfigId);
    if (!config) throw new Error("这个角色还没有绑定聊天模型");

    let images: Image[] = [];
    if (blob.type.startsWith("image")) {
        const bitmap = await createImageBitmap(blob);
        images = [shrink(bitmap, bitmap.width, bitmap.height)];
    } else if (blob.type.startsWith("video")) {
        images = await videoFrames(blob, interval);
    }

    // 返回 null 表示模型或接口不接受这次内容
    const ask = async (withSound: boolean): Promise<string | null> => {
        const prompt = `用中文客观描述这段素材，${images.length > 3 ? "图片是同一视频按时间顺序抽的帧，请按先后说明发生了什么，250字以内" : "100字以内"}：画面里有什么${withSound ? "，听到了什么（人声说的话尽量照录）" : ""}。没看到或没听到的不要猜。`;
        let payload = buildProviderRequest(config, null, [
            { role: "user", content: [{ type: "text", text: prompt }, ...images] },
        ]);
        if (withSound) {
            await queueCallAudio(blob, prompt);
            const attached = attachCallAudio(payload);
            if (!attached) return null;
            payload = attached;
        }
        const res = await fetchLlmPayload(payload);
        if (!res.ok) return null;
        return parseProviderResponse(payload.providerKind, await res.json()).content?.trim() || null;
    };

    if (!blob.type.startsWith("image")) {
        const heard = await ask(true);
        if (heard) return heard;
        if (!images.length) throw new Error("当前模型听不了声音，请换支持音频输入的模型，或手动填写内容");
    }
    const seen = await ask(false);
    if (!seen) throw new Error("当前模型看不了画面，请换支持看图的模型，或手动填写内容");
    return blob.type.startsWith("video") ? `${seen}（仅画面，没听到声音）` : seen;
}
