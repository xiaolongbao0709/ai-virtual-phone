// 消息提示音、来电铃声和后台保活音频。设置与音频本体分开存，避免每次读开关都解析大字符串
import { kvGet, kvRemove, kvSet } from "./kv-db";

export type SoundKind = "send" | "receive" | "typing" | "ringtone" | "keepalive";
export const SOUND_CHANGED_EVENT = "sound-settings-changed";
export const SOUND_MAX_MB: Record<SoundKind, number> = { send: 1, receive: 1, typing: 1, ringtone: 3, keepalive: 8 };

export type SoundConfig = { on: boolean; volume: number; name?: string };
const CONFIG_KEY = "sound_settings_v1";
const dataKey = (kind: SoundKind) => `sound_data_${kind}_v1`;
const DEFAULTS: Record<SoundKind, SoundConfig> = {
    send: { on: true, volume: 0.6 },
    receive: { on: true, volume: 0.8 },
    typing: { on: true, volume: 0.6 },
    ringtone: { on: true, volume: 0.8 },
    keepalive: { on: true, volume: 0.5 },
};

function readAll(): Partial<Record<SoundKind, Partial<SoundConfig>>> {
    try { return JSON.parse(kvGet(CONFIG_KEY) || "{}"); } catch { return {}; }
}
export const loadSoundConfig = (kind: SoundKind): SoundConfig => ({ ...DEFAULTS[kind], ...readAll()[kind] });
export function saveSoundConfig(kind: SoundKind, change: Partial<SoundConfig>) {
    kvSet(CONFIG_KEY, JSON.stringify({ ...readAll(), [kind]: { ...loadSoundConfig(kind), ...change } }));
    window.dispatchEvent(new Event(SOUND_CHANGED_EVENT));
}

export function loadSoundBlob(kind: SoundKind): Blob | null {
    const url = kvGet(dataKey(kind));
    if (!url) return null;
    const [head, body] = url.split(",");
    return new Blob([Uint8Array.from(atob(body), c => c.charCodeAt(0))], { type: head.slice(5).split(";")[0] });
}

let context: AudioContext | null = null;
const decoded = new Map<SoundKind, AudioBuffer>();

function audioContext(): AudioContext | null {
    if (typeof window === "undefined" || !window.AudioContext) return null;
    context ??= new AudioContext();
    return context;
}

/** 浏览器要求在用户手势里启用音频；切后台回来可能又被挂起，所以监听一直保留 */
export function installSoundUnlock(): () => void {
    const unlock = () => {
        const ctx = audioContext();
        if (ctx && ctx.state !== "running") void ctx.resume().catch(() => {});
    };
    document.addEventListener("pointerdown", unlock, true);
    return () => document.removeEventListener("pointerdown", unlock, true);
}

export async function saveSoundFile(kind: SoundKind, file: File): Promise<void> {
    if (file.size > SOUND_MAX_MB[kind] * 1024 * 1024) throw new Error(`文件太大，请控制在 ${SOUND_MAX_MB[kind]}MB 以内`);
    const ctx = audioContext();
    if (!ctx) throw new Error("当前浏览器不支持播放音频");
    // 先试解码，放不出来的格式不保存
    try { await ctx.decodeAudioData(await file.arrayBuffer()); } catch { throw new Error("这个文件无法播放，请换 mp3、wav 或 m4a"); }
    const url = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(new Error("读取文件失败"));
        reader.readAsDataURL(file);
    });
    decoded.delete(kind);
    kvSet(dataKey(kind), url);
    saveSoundConfig(kind, { name: file.name, on: true });
}

export function resetSoundFile(kind: SoundKind) {
    decoded.delete(kind);
    kvRemove(dataKey(kind));
    saveSoundConfig(kind, { name: undefined });
}

// 默认提示音现场合成，不用打包音频文件
function beep(ctx: AudioContext, notes: number[], volume: number) {
    notes.forEach((freq, i) => {
        const osc = ctx.createOscillator(), gain = ctx.createGain(), at = ctx.currentTime + i * 0.09;
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(Math.max(0.001, volume * 0.35), at + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
        osc.connect(gain).connect(ctx.destination);
        osc.start(at);
        osc.stop(at + 0.18);
    });
}

// 打字声：一小段滤过的噪声，像按键轻响
function keyTap(ctx: AudioContext, volume: number, at: number) {
    const length = Math.floor(ctx.sampleRate * 0.028);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 4;
    const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
    source.buffer = buffer;
    filter.type = "bandpass";
    filter.frequency.value = 2200 + Math.random() * 900;
    filter.Q.value = 1.1;
    gain.gain.value = volume * 0.6;
    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start(at);
}

async function play(kind: SoundKind, loop: boolean): Promise<AudioBufferSourceNode | null> {
    const ctx = audioContext();
    if (!ctx) return null;
    if (ctx.state !== "running") await Promise.race([ctx.resume(), new Promise(done => setTimeout(done, 300))]);
    if (ctx.state !== "running") return null; // 还没解锁就放弃，避免之后一股脑补放
    let buffer = decoded.get(kind);
    const blob = buffer ? null : loadSoundBlob(kind);
    if (blob) {
        buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
        decoded.set(kind, buffer);
    }
    const { volume } = loadSoundConfig(kind);
    if (!buffer) {
        if (kind === "send") beep(ctx, [880], volume);
        if (kind === "receive") beep(ctx, [988, 1319], volume);
        if (kind === "typing") keyTap(ctx, volume, ctx.currentTime);
        return null;
    }
    const source = ctx.createBufferSource(), gain = ctx.createGain();
    source.buffer = buffer;
    source.loop = loop;
    gain.gain.value = volume;
    source.connect(gain).connect(ctx.destination);
    source.start();
    // 打字声一个字响一次，长音频只取开头，免得叠成一片
    if (kind === "typing") source.stop(ctx.currentTime + 0.25);
    return source;
}

const lastPlayed: Partial<Record<SoundKind, number>> = {};
/** force 用于设置页试听：忽略开关和防连响 */
export function playSound(kind: "send" | "receive" | "typing" | "ringtone", force = false) {
    if (!force) {
        if (!loadSoundConfig(kind).on || Date.now() - (lastPlayed[kind] ?? 0) < (kind === "typing" ? 40 : 350)) return;
        lastPlayed[kind] = Date.now();
    }
    void play(kind, false).catch(e => console.warn("[sound] 播放失败", e));
}

let ringCount = 0;
let ring: AudioBufferSourceNode | null = null;
/** 来电铃声：只有上传了铃声才响。返回停止函数；多处同时调用只响一份 */
export function startRingtone(): () => void {
    if (!loadSoundConfig("ringtone").on || !kvGet(dataKey("ringtone"))) return () => {};
    if (ringCount++ === 0) {
        void play("ringtone", true).then(source => {
            if (!ringCount || ring) source?.stop();
            else ring = source;
        }).catch(e => console.warn("[sound] 铃声播放失败", e));
    }
    let stopped = false;
    return () => {
        if (stopped) return;
        stopped = true;
        if (--ringCount === 0) { ring?.stop(); ring = null; }
    };
}
