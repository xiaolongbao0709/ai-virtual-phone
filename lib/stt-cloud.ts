// lib/stt-cloud.ts — 云端语音识别（按住说话）
//
// 非 iOS 设备的通话不再依赖浏览器 Web Speech API（国内安卓基本不可用，且持续
// 开麦会把整页音频会话钉在通话模式）。改为微信式按住说话：按住用 MediaRecorder
// 录一段音，松手后发给 OpenAI 兼容的 /audio/transcriptions 转文字。麦克风只在
// 按住的几秒内打开，松手立刻释放，不再有音频会话残留问题。
// iOS 保持原有 Web Speech 免提方案（见 tts-service.ts 的会话说明）。

import { loadBindingConfig, loadVoiceConfigs, resolveBinding } from "./settings-storage";
import type { VoiceApiConfig } from "./settings-types";
import { kvGet, kvSet } from "./kv-db";

export type CloudSttConfig = {
    baseUrl: string;
    apiKey: string;
    model: string;
    provider?: string;
};

const DEFAULT_STT_MODEL = "whisper-1";
const TRANSCRIBE_TIMEOUT_MS = 60_000;
// 录音兜底上限：忘记松手/指针事件丢失时自动停，避免无限占用麦克风
const MAX_RECORDING_MS = 60_000;

function toCloudSttConfig(config: VoiceApiConfig | undefined | null): CloudSttConfig | null {
    if (!config || !["OpenAI", "SiliconFlow", "Deepgram"].includes(config.provider)) return null;
    if (!config.apiKey?.trim()) return null;
    if (config.enableSTT === false) return null;
    return {
        baseUrl: (config.baseUrl || "https://api.openai.com/v1").trim().replace(/\/+$/, ""),
        apiKey: config.apiKey.trim(),
        model: config.sttModel?.trim()
            || (config.provider === "SiliconFlow" ? "FunAudioLLM/SenseVoiceSmall"
                : config.provider === "Deepgram" ? "nova-2" : DEFAULT_STT_MODEL),
        provider: config.provider,
    };
}

/** 按 id 取一个能做语音识别的语音配置；被删掉或停用时返回 null */
export function findCloudSttConfig(id?: string): CloudSttConfig | null {
    return toCloudSttConfig(loadVoiceConfigs().find(c => c.id === id));
}

/**
 * 解析可用的云端识别配置：优先角色绑定的语音配置（须为 OpenAI 兼容且启用 STT），
 * 否则取第一个满足条件的语音配置。没有则返回 null（通话回落到旧输入方式）。
 */
export function resolveCloudSttConfig(characterId?: string): CloudSttConfig | null {
    const configs = loadVoiceConfigs();
    // 手动选过的接口最优先；被删掉或停用时回到自动
    const chosen = toCloudSttConfig(configs.find(c => c.id === getSttChoice()));
    if (chosen) return chosen;
    // 单独添加的语音识别服务（SiliconFlow / Deepgram）优先于 OpenAI 配置
    for (const config of configs) {
        if (config.provider !== "SiliconFlow" && config.provider !== "Deepgram") continue;
        const dedicated = toCloudSttConfig(config);
        if (dedicated) return dedicated;
    }
    if (characterId) {
        const bindings = loadBindingConfig();
        const slot = resolveBinding(bindings, characterId, "chat");
        const bound = configs.find(c => c.id === slot.voiceConfigId);
        const fromBound = toCloudSttConfig(bound);
        if (fromBound) return fromBound;
    }
    for (const config of configs) {
        const cloud = toCloudSttConfig(config);
        if (cloud) return cloud;
    }
    return null;
}

export function isCallRecordingSupported(): boolean {
    return typeof navigator !== "undefined"
        && !!navigator.mediaDevices?.getUserMedia
        && typeof MediaRecorder !== "undefined";
}

export type ActiveCallRecording = {
    /** 松手：停止录音并返回音频（没录到内容返回 null）。 */
    stop: () => Promise<Blob | null>;
    /** 取消：丢弃已录内容，立即释放麦克风。 */
    cancel: () => void;
};

/** 按下开始录音。resolve 时麦克风已经在录；权限被拒等失败会 reject。 */
export async function startCallRecording(
    /** 免提模式：true = 说完了，false = 一直没人说话 */
    onSilence?: (spoke: boolean) => void,
): Promise<ActiveCallRecording> {
    if (!isCallRecordingSupported()) throw new Error("当前环境不支持录音");

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => {
        throw new Error("麦克风权限被拒绝或不可用");
    });

    // 优先 opus：体积小、转写接口普遍支持
    const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]
        .find(m => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } });
    const recorder = mime
        ? new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32_000 })
        : new MediaRecorder(stream);

    const chunks: Blob[] = [];
    let finished = false;
    let cancelled = false;
    let resolveStop: ((blob: Blob | null) => void) | null = null;

    // 按音量判断是否说完
    let audio: AudioContext | null = null;
    let meter = 0;
    if (onSilence) {
        audio = new AudioContext();
        void audio.resume();
        const analyser = audio.createAnalyser();
        audio.createMediaStreamSource(stream).connect(analyser);
        const samples = new Uint8Array(analyser.fftSize);
        const startedAt = Date.now();
        let lastVoice = 0;
        meter = window.setInterval(() => {
            analyser.getByteTimeDomainData(samples);
            const rms = Math.sqrt(samples.reduce((sum, v) => sum + ((v - 128) / 128) ** 2, 0) / samples.length);
            const now = Date.now();
            if (rms > 0.025) lastVoice = now;
            const done = lastVoice > 0 && (now - lastVoice > 1300 || now - startedAt > 55_000);
            if (done || (!lastVoice && now - startedAt > 8000)) {
                window.clearInterval(meter);
                onSilence(done);
            }
        }, 100);
    }

    const releaseMic = () => {
        window.clearInterval(meter);
        void audio?.close().catch(() => {});
        audio = null;
        try { stream.getTracks().forEach(track => track.stop()); } catch { /* ignore */ }
    };

    recorder.ondataavailable = event => {
        if (event.data && event.data.size) chunks.push(event.data);
    };
    recorder.onstop = () => {
        if (finished) return;
        finished = true;
        window.clearTimeout(maxTimer);
        releaseMic();
        if (cancelled) { resolveStop?.(null); return; }
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        resolveStop?.(blob.size > 0 ? blob : null);
    };
    recorder.onerror = () => {
        if (finished) return;
        finished = true;
        window.clearTimeout(maxTimer);
        releaseMic();
        resolveStop?.(null);
    };

    const maxTimer = window.setTimeout(() => {
        try { recorder.stop(); } catch { /* ignore */ }
    }, MAX_RECORDING_MS);

    recorder.start();

    return {
        stop: () => new Promise<Blob | null>(resolve => {
            resolveStop = resolve;
            if (finished) { resolve(null); return; }
            try { recorder.stop(); } catch { recorder.onstop?.(new Event("stop") as never); }
        }),
        cancel: () => {
            cancelled = true;
            if (finished) return;
            try { recorder.stop(); } catch {
                finished = true;
                window.clearTimeout(maxTimer);
                releaseMic();
            }
        },
    };
}

/** 调 OpenAI 兼容 /audio/transcriptions 把录音转文字。 */
export async function transcribeAudioBlob(blob: Blob, config: CloudSttConfig): Promise<string> {
    const type = (blob.type || "").toLowerCase();
    const ext = type.includes("mp4") ? "mp4"
        : type.includes("ogg") ? "ogg"
        : type.includes("wav") ? "wav"
        : "webm";
    const form = new FormData();
    form.set("model", config.model);
    form.set("file", blob, `speech.${ext}`);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TRANSCRIBE_TIMEOUT_MS);
    try {
        const deepgram = config.provider === "Deepgram";
        const url = deepgram
            ? `${config.baseUrl}/listen?model=${encodeURIComponent(config.model)}&language=zh-CN&smart_format=true`
            : `${config.baseUrl}/audio/transcriptions`;
        const res = await fetch(url, {
            method: "POST",
            headers: deepgram
                ? { Authorization: `Token ${config.apiKey}`, "Content-Type": blob.type || "audio/webm" }
                : { Authorization: `Bearer ${config.apiKey}` },
            body: deepgram ? blob : form,
            signal: controller.signal,
        });
        if (!res.ok) {
            const text = await res.text().catch(() => "");
            throw new Error(`语音识别 API 错误 ${res.status}: ${text.slice(0, 200)}`);
        }
        const contentType = (res.headers.get("content-type") || "").toLowerCase();
        if (contentType.includes("json")) {
            const data = await res.json() as { text?: unknown; results?: { channels?: { alternatives?: { transcript?: string }[] }[] } };
            if (deepgram) return data.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() || "";
            return typeof data.text === "string" ? data.text.trim() : "";
        }
        // response_format=text 风格的中转直接回纯文本
        return (await res.text()).trim();
    } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") {
            throw new Error(`语音识别超时（超过 ${Math.round(TRANSCRIBE_TIMEOUT_MS / 1000)} 秒无响应）`);
        }
        throw e;
    } finally {
        clearTimeout(timer);
    }
}

const STT_CHOICE = "stt-config-choice-v1";

/** 空字符串 = 自动选择 */
export function getSttChoice(): string {
    return kvGet(STT_CHOICE) || "";
}

export function setSttChoice(id: string): void {
    kvSet(STT_CHOICE, id);
}

export function listSttOptions(): { id: string; label: string }[] {
    return loadVoiceConfigs().flatMap(c => {
        const usable = toCloudSttConfig(c);
        return usable ? [{ id: c.id, label: `${c.name || c.provider} · ${usable.model}` }] : [];
    });
}
