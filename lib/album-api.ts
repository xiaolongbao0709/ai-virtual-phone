// 角色相册的识别接口设置（按角色保存）和长音频分段识别
import { kvGet, kvSet } from "./kv-db";

export type AlbumApiSetting = { sttConfigId?: string; visionConfigId?: string };

const key = (characterId: string) => `character-album-api:${characterId}`;

export function loadAlbumApi(characterId: string): AlbumApiSetting {
    try { return JSON.parse(kvGet(key(characterId)) || "{}") || {}; } catch { return {}; }
}

export function saveAlbumApi(characterId: string, setting: AlbumApiSetting): void {
    kvSet(key(characterId), JSON.stringify(setting));
}

export const SEGMENT_SECONDS = 60;
const RATE = 16000;

function wav(samples: Float32Array): Blob {
    const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
    const tag = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    tag(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); tag(8, "WAVEfmt ");
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    tag(36, "data"); view.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
    return new Blob([view], { type: "audio/wav" });
}

/** 在每段末尾前 10 秒里找最安静的 0.2 秒下刀，尽量不把一句话切开 */
export function cutPoints(samples: Float32Array, rate = RATE, seconds = SEGMENT_SECONDS): number[] {
    const max = seconds * rate, win = Math.round(rate * 0.2);
    const points = [0];
    let start = 0;
    while (samples.length - start > max) {
        let best = start + max, quietest = Infinity;
        for (let at = start + max - 10 * rate; at + win <= start + max; at += win) {
            let energy = 0;
            for (let i = at; i < at + win; i++) energy += samples[i] * samples[i];
            if (energy < quietest) { quietest = energy; best = at + (win >> 1); }
        }
        points.push(best);
        start = best;
    }
    points.push(samples.length);
    return points;
}

/** 解出声音并切段（16kHz 单声道 wav）；浏览器解不了时返回 null */
export async function splitAudio(blob: Blob): Promise<{ duration: number; parts: (() => Blob)[] } | null> {
    try {
        const ctx = new OfflineAudioContext(1, 1, RATE);
        const samples = (await ctx.decodeAudioData(await blob.arrayBuffer())).getChannelData(0);
        const points = cutPoints(samples);
        // 用到哪段才生成哪段，省内存
        return { duration: samples.length / RATE, parts: points.slice(1).map((end, i) => () => wav(samples.subarray(points[i], end))) };
    } catch (e) {
        console.warn("[album] 解码声音失败", e);
        return null;
    }
}

/** 逐段识别，失败的段重试一次；全部失败才报错 */
export async function transcribeParts(parts: (() => Blob)[], run: (part: Blob) => Promise<string>, onProgress?: (text: string) => void): Promise<string> {
    const out: string[] = [];
    let failed = 0, lastError: unknown;
    for (let i = 0; i < parts.length; i++) {
        onProgress?.(parts.length > 1 ? `正在识别第 ${i + 1}/${parts.length} 段…` : "正在识别声音…");
        const part = parts[i]();
        try {
            out.push(await run(part).catch(() => run(part)));
        } catch (e) {
            lastError = e; failed++;
            out.push(`［第 ${i + 1} 段没识别出来］`);
        }
    }
    if (failed === parts.length) throw lastError;
    return out.filter(Boolean).join("\n");
}
