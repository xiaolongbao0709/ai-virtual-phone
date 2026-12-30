// 让角色绑定的聊天模型实际看一遍图片/视频画面、听一遍声音，记下内容
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "./settings-storage";
import { isNativeAnthropicApi } from "./api-helpers";
import { buildProviderRequest, parseProviderResponse } from "./llm-provider-adapter";
import { fetchLlmPayload } from "./llm-http";
import { attachCallAudio, queueCallAudio } from "./call-audio";

type Image = { type: "image_url"; image_url: { url: string; detail: "low" | "high" } };

function shrink(source: CanvasImageSource, w: number, h: number): Image {
    const scale = Math.min(1, 768 / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas.getContext("2d")?.drawImage(source, 0, 0, canvas.width, canvas.height);
    return { type: "image_url", image_url: { url: canvas.toDataURL("image/jpeg", 0.7), detail: "low" } };
}

/** 长边超过短边这么多倍算长图，整张缩小会糊到看不清，要分段看 */
const LONG_RATIO = 2;
const MAX_SLICES = 16;

function slices(source: ImageBitmap): Image[] {
    const { width: w, height: h } = source;
    const tall = h >= w;
    const long = tall ? h : w, short = tall ? w : h;
    if (long / short <= LONG_RATIO) return [shrink(source, w, h)];
    // 每段约 1.5 倍短边；太长时加大每段，保证从头到尾都看到
    const count = Math.min(MAX_SLICES, Math.ceil(long / (short * 1.5)));
    const step = long / count;
    const overlap = short * 0.08; // 段间重叠，避免一行字被切成两半
    return Array.from({ length: count }, (_, i) => {
        const start = Math.max(0, i * step - overlap);
        const size = Math.min(long, (i + 1) * step) - start;
        const scale = Math.min(1, 768 / short, 1536 / size);
        const canvas = document.createElement("canvas");
        canvas.width = Math.round((tall ? w : size) * scale);
        canvas.height = Math.round((tall ? size : h) * scale);
        canvas.getContext("2d")?.drawImage(source, tall ? 0 : start, tall ? start : 0, tall ? w : size, tall ? size : h, 0, 0, canvas.width, canvas.height);
        return { type: "image_url", image_url: { url: canvas.toDataURL("image/jpeg", 0.8), detail: "high" } };
    });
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
        images = slices(bitmap);
        bitmap.close();
    } else if (blob.type.startsWith("video")) {
        images = await videoFrames(blob, interval);
    }

    // 返回 null 表示模型或接口不接受这次内容
    const ask = async (withSound: boolean): Promise<string | null> => {
        const longImage = blob.type.startsWith("image") && images.length > 1;
        const prompt = longImage
            ? "这些图片是同一张长图按从上到下（横向长图则从左到右）的顺序切开的，相邻两张有少量重叠。请当作一张图完整看完，用中文按顺序客观概括内容，重要的文字尽量照录，重叠部分不要重复，600字以内。看不清的不要猜。"
            : `用中文客观描述这段素材，${images.length > 3 ? "图片是同一视频按时间顺序抽的帧，请按先后说明发生了什么，250字以内" : "100字以内"}：画面里有什么${withSound ? "，听到了什么（人声说的话尽量照录）" : ""}。没看到或没听到的不要猜。`;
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

    // 这类接口收不了音频，直接只看画面，避免弹出提示框
    // 提取声音要把整个文件读进内存，太大的只看画面
    const canHear = blob.size <= 25 * 1024 * 1024;
    if (!canHear && !images.length) throw new Error("音频超过 25MB，没法让角色听，请手动填写内容");
    if (canHear && !blob.type.startsWith("image") && !isNativeAnthropicApi(config)) {
        const heard = await ask(true);
        if (heard) return heard;
        if (!images.length) throw new Error("当前模型听不了声音，请换支持音频输入的模型，或手动填写内容");
    }
    const seen = await ask(false);
    if (!seen) throw new Error("当前模型看不了画面，请换支持看图的模型，或手动填写内容");
    return blob.type.startsWith("video") ? `${seen}（仅画面，没听到声音）` : seen;
}
