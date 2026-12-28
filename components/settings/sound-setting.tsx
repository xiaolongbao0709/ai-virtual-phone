"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Play, Square } from "lucide-react";
import { ThemeSwitch } from "./theme-switch";
import { loadSoundBlob, loadSoundConfig, playSound, resetSoundFile, saveSoundConfig, saveSoundFile, SOUND_CHANGED_EVENT, SOUND_MAX_MB, type SoundKind } from "@/lib/sound-effects";
import "./sound-setting.css";

type Row = { kind: SoundKind; label: string; fallback: string };
const GROUPS: { title: string; rows: Row[] }[] = [
    { title: "聊天", rows: [
        { kind: "send", label: "发送消息", fallback: "默认" },
        { kind: "receive", label: "收到消息", fallback: "默认" },
        { kind: "typing", label: "双屏打字", fallback: "默认按键声" },
    ] },
    { title: "来电与后台", rows: [
        { kind: "ringtone", label: "来电铃声", fallback: "未设置，只振动" },
        { kind: "keepalive", label: "后台保活", fallback: "静音，需打开「后台保活」" },
    ] },
];
const synthesized = (kind: SoundKind) => kind === "send" || kind === "receive" || kind === "typing";

export function SoundSetting({ onNotice }: { onNotice: (text: string) => void }) {
    const [, setTick] = useState(0);
    const [ready, setReady] = useState(false);
    const preview = useRef<HTMLAudioElement | null>(null);
    const [playing, setPlaying] = useState<SoundKind | null>(null);
    const taps = useRef<number[]>([]);

    const stopPreview = () => {
        if (!preview.current) return;
        preview.current.pause();
        URL.revokeObjectURL(preview.current.src);
        preview.current = null;
        setPlaying(null);
    };
    useEffect(() => {
        setReady(true);
        const refresh = () => setTick(n => n + 1);
        window.addEventListener(SOUND_CHANGED_EVENT, refresh);
        return () => { window.removeEventListener(SOUND_CHANGED_EVENT, refresh); preview.current?.pause(); taps.current.forEach(window.clearTimeout); };
    }, []);

    // 铃声和保活音频比较长，试听要能停
    const listen = (kind: SoundKind) => {
        if (kind === "typing") {
            // 连敲几下，听起来才像在打字
            taps.current.forEach(window.clearTimeout);
            taps.current = [0, 110, 210, 350, 450, 600].map(ms => window.setTimeout(() => playSound("typing", true), ms));
            return;
        }
        if (kind === "send" || kind === "receive") { playSound(kind, true); return; }
        const same = playing === kind;
        stopPreview();
        if (same) return;
        const blob = loadSoundBlob(kind);
        if (!blob) return;
        const audio = new Audio(URL.createObjectURL(blob));
        audio.volume = loadSoundConfig(kind).volume;
        audio.onended = stopPreview;
        preview.current = audio;
        setPlaying(kind);
        void audio.play().catch(() => { stopPreview(); onNotice("播放失败"); });
    };
    const pick = async (kind: SoundKind, input: HTMLInputElement) => {
        const file = input.files?.[0];
        input.value = "";
        if (!file) return;
        stopPreview();
        try { await saveSoundFile(kind, file); onNotice("已更换"); }
        catch (e) { onNotice(e instanceof Error ? e.message : "更换失败"); }
    };

    if (!ready) return null;
    return (
        <div className="snd">
            {GROUPS.map(group => (
                <section key={group.title}>
                    <h3>{group.title}</h3>
                    <ul>
                        {group.rows.map(({ kind, label, fallback }) => {
                            const config = loadSoundConfig(kind);
                            const custom = Boolean(config.name);
                            const off = kind !== "keepalive" && !config.on;
                            const percent = Math.round(config.volume * 100);
                            return (
                                <li key={kind} className={off ? "off" : undefined}>
                                    <button type="button" className="snd-play" disabled={!custom && !synthesized(kind)}
                                        aria-label={playing === kind ? `停止试听${label}` : `试听${label}`} onClick={() => listen(kind)}>
                                        {playing === kind ? <Square size={12} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
                                    </button>
                                    <div className="snd-name">
                                        <b>{label}</b>
                                        <small>{config.name || fallback}</small>
                                    </div>
                                    {kind !== "keepalive" ? <ThemeSwitch label={label} checked={config.on} onChange={on => saveSoundConfig(kind, { on })} /> : <span />}
                                    <div className="snd-controls">
                                        <input type="range" min={0} max={100} value={percent} aria-label={`${label}音量`} style={{ "--fill": `${percent}%` } as CSSProperties}
                                            onChange={e => { saveSoundConfig(kind, { volume: Number(e.target.value) / 100 }); if (playing === kind && preview.current) preview.current.volume = Number(e.target.value) / 100; }} />
                                        <label className="snd-link">
                                            换声音
                                            <input type="file" className="snd-file" aria-label={`上传${label}音频，最大 ${SOUND_MAX_MB[kind]}MB`} accept="audio/*,.mp3,.wav,.m4a" onChange={e => void pick(kind, e.target)} />
                                        </label>
                                        {custom && <button type="button" className="snd-link" onClick={() => { stopPreview(); resetSoundFile(kind); }}>还原</button>}
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                </section>
            ))}
            <p>可换成 mp3、wav、m4a。聊天音效限 1MB，铃声 3MB，保活音频 8MB。</p>
        </div>
    );
}
