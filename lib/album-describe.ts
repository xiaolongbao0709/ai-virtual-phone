// 实际看一遍图片/视频画面、听一遍声音，记下内容。默认用角色的聊天模型，相册里可以另选接口
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "./settings-storage";
import { isNativeAnthropicApi } from "./api-helpers";
import { buildProviderRequest, parseProviderResponse } from "./llm-provider-adapter";
import { fetchLlmPayload } from "./llm-http";
import { attachCallAudio, queueCallAudio } from "./call-audio";
import { loadAlbumApi, splitAudio, transcribeParts } from "./album-api";
import { findCloudSttConfig, transcribeAudioBlob } from "./stt-cloud";
import type { ApiConfig } from "./settings-types";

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

/** 解声音要把整个文件读进内存，超过这个大小就不解了 */
const MAX_AUDIO_BYTES = 200 * 1024 * 1024;
/** 内容描述会随每次聊天带给角色，所以限长；更长的原文单独保存 */
const NOTE_LIMIT = 800;

async function request(config: ApiConfig, prompt: string, images: Image[] = [], sound?: Blob): Promise<string | null> {
    let payload = buildProviderRequest(config, null, [
        { role: "user", content: [{ type: "text", text: prompt }, ...images] },
    ]);
    if (sound) {
        await queueCallAudio(sound, prompt);
        const attached = attachCallAudio(payload);
        if (!attached) return null;
        payload = attached;
    }
    const res = await fetchLlmPayload(payload);
    if (!res.ok) return null;
    return parseProviderResponse(payload.providerKind, await res.json()).content?.trim() || null;
}

export async function describeMedia(characterId: string, blob: Blob, interval = 1, hooks: {
    onProgress?: (text: string) => void;
    /** 声音原文太长、描述里放不下时回传 */
    onTranscript?: (text: string) => void;
} = {}): Promise<string> {
    const configs = loadApiConfigs();
    const slot = resolveBinding(loadBindingConfig(), characterId, "chat");
    const chat = configs.find(c => c.id === slot.apiConfigId);
    const setting = loadAlbumApi(characterId);
    const stt = findCloudSttConfig(setting.sttConfigId);
    const vision = configs.find(c => c.id === setting.visionConfigId) ?? chat;
    const isImage = blob.type.startsWith("image");
    const isVideo = blob.type.startsWith("video");

    let images: Image[] = [];
    if (isImage) {
        const bitmap = await createImageBitmap(blob);
        images = slices(bitmap);
        bitmap.close();
    } else if (isVideo) {
        images = await videoFrames(blob, interval);
    }

    const look = async (): Promise<string> => {
        if (!vision) throw new Error("还没有可用的图文描述接口：请在相册里选一个，或给角色绑定聊天模型");
        hooks.onProgress?.("正在看画面…");
        const prompt = isImage && images.length > 1
            ? "这些图片是同一张长图按从上到下（横向长图则从左到右）的顺序切开的，相邻两张有少量重叠。请当作一张图完整看完，用中文按顺序客观概括内容，重要的文字尽量照录，重叠部分不要重复，600字以内。看不清的不要猜。"
            : `用中文客观描述这段素材，${images.length > 3 ? "图片是同一视频按时间顺序抽的帧，请按先后说明发生了什么，250字以内" : "100字以内"}：画面里有什么。没看到的不要猜。`;
        const seen = await request(vision, prompt, images);
        if (!seen) throw new Error("当前模型看不了画面，请换支持看图的接口，或手动填写内容");
        return seen;
    };
    if (isImage) return look();

    const tooBig = blob.size > MAX_AUDIO_BYTES;
    const audio = tooBig ? null : await splitAudio(blob);
    const chatCanHear = chat && !isNativeAnthropicApi(chat) ? chat : null;

    // 没有另选接口、内容又短：和以前一样，让聊天模型一次看完听完（能听出音乐等非人声）
    if (!stt && !setting.visionConfigId && chatCanHear && audio && audio.parts.length === 1) {
        const prompt = `用中文客观描述这段素材，${images.length > 3 ? "图片是同一视频按时间顺序抽的帧，请按先后说明发生了什么，250字以内" : "100字以内"}：画面里有什么，听到了什么（人声说的话尽量照录）。没看到或没听到的不要猜。`;
        const heard = await request(chatCanHear, prompt, images, audio.parts[0]());
        if (heard) return heard;
    }

    let speech: string | null = null;
    let soundError = tooBig ? "文件超过 200MB，没有识别声音" : "";
    try {
        if (stt) {
            if (audio) speech = await transcribeParts(audio.parts, part => transcribeAudioBlob(part, stt), hooks.onProgress);
            // 浏览器解不了的格式，不大的话直接交给识别接口
            else if (blob.size <= 25 * 1024 * 1024) speech = await transcribeAudioBlob(blob, stt);
            else if (!tooBig) soundError = "浏览器解不开这个文件的声音";
        } else if (chatCanHear && audio) {
            speech = await transcribeParts(audio.parts, async part => {
                const text = await request(chatCanHear, "请把这段录音里的话逐字记下来，只输出内容本身；没有人声就用一句话说明听到了什么声音。", [], part);
                if (!text) throw new Error("当前模型听不了声音，请在相册里选一个语音识别接口");
                return text;
            }, hooks.onProgress);
        } else if (!tooBig) {
            soundError = audio ? "当前模型听不了声音，请在相册里选一个语音识别接口" : "浏览器解不开这个文件的声音";
        }
    } catch (e) {
        soundError = e instanceof Error ? e.message : String(e);
    }

    const seen = isVideo ? await look() : "";
    if (speech === null) {
        if (!isVideo) throw new Error(soundError || "没能识别声音，请手动填写内容");
        return `${seen}（仅画面，没听到声音）`;
    }
    const heard = speech || "（没有听到人声）";
    const full = isVideo ? `画面：${seen}\n声音：${heard}` : heard;
    if (full.length <= NOTE_LIMIT) return full;

    // 原文太长：另存全文，描述里放摘要
    hooks.onTranscript?.(heard);
    hooks.onProgress?.("内容较长，正在整理摘要…");
    const summary = vision && await request(vision, `下面是一段${isVideo ? "视频的画面描述和声音原文" : "录音的文字记录"}。请用中文按先后顺序客观概括，600字以内，不要编造。\n\n${full}`).catch(() => null);
    return (summary || full).slice(0, NOTE_LIMIT);
}
