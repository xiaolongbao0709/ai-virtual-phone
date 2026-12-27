"use client";

import { useEffect, useRef, useState } from "react";
import { ThemeSwitch } from "./theme-switch";
import { loadSoundBlob, loadSoundConfig, playSound, resetSoundFile, saveSoundConfig, saveSoundFile, SOUND_CHANGED_EVENT, SOUND_MAX_MB, type SoundKind } from "@/lib/sound-effects";

const ROWS: { kind: SoundKind; label: string; fallback: string }[] = [
    { kind: "send", label: "消息发送音", fallback: "默认提示音" },
    { kind: "receive", label: "消息接收音", fallback: "默认提示音" },
    { kind: "ringtone", label: "来电铃声", fallback: "未设置（只振动）" },
    { kind: "keepalive", label: "后台保活音频", fallback: "默认静音" },
];

const hint = { fontSize: "calc(11px*var(--app-text-scale,1))", color: "var(--c-icon)", lineHeight: 1.4 };

export function SoundSetting({ onNotice }: { onNotice: (text: string) => void }) {
    const [, setTick] = useState(0);
    const [ready, setReady] = useState(false);
    const preview = useRef<HTMLAudioElement | null>(null);

    const stopPreview = () => {
        if (!preview.current) return;
        preview.current.pause();
        URL.revokeObjectURL(preview.current.src);
        preview.current = null;
        setTick(n => n + 1);
    };
    useEffect(() => {
        setReady(true);
        const refresh = () => setTick(n => n + 1);
        window.addEventListener(SOUND_CHANGED_EVENT, refresh);
        return () => { window.removeEventListener(SOUND_CHANGED_EVENT, refresh); preview.current?.pause(); };
    }, []);

    // 铃声和保活音频比较长，试听要能停
    const listen = (kind: SoundKind) => {
        if (kind === "send" || kind === "receive") { playSound(kind, true); return; }
        if (preview.current) { stopPreview(); return; }
        const blob = loadSoundBlob(kind);
        if (!blob) return;
        const audio = new Audio(URL.createObjectURL(blob));
        audio.volume = loadSoundConfig(kind).volume;
        audio.onended = stopPreview;
        preview.current = audio;
        void audio.play().catch(() => onNotice("播放失败"));
        setTick(n => n + 1);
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
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <p style={hint}>支持 mp3、wav、m4a。保活音频需要同时打开「后台保活」才会播放</p>
            {ROWS.map(({ kind, label, fallback }) => {
                const config = loadSoundConfig(kind);
                const custom = Boolean(config.name);
                return (
                    <div key={kind} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                            <div style={{ minWidth: 0 }}>
                                <div style={{ fontSize: "calc(13px*var(--app-text-scale,1))", color: "var(--c-text)" }}>{label}</div>
                                <div style={{ ...hint, overflowWrap: "anywhere" }}>{config.name || fallback}（上限 {SOUND_MAX_MB[kind]}MB）</div>
                            </div>
                            {kind !== "keepalive" && <ThemeSwitch label={label} checked={config.on} onChange={on => saveSoundConfig(kind, { on })} />}
                        </div>
                        <input type="range" min={0} max={100} value={Math.round(config.volume * 100)} aria-label={`${label}音量`} className="ui-slider" data-ui="slider"
                            onChange={e => saveSoundConfig(kind, { volume: Number(e.target.value) / 100 })} />
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                            <label className="ui-btn ui-btn-action" style={{ cursor: "pointer" }}>
                                更换
                                <input type="file" accept="audio/*,.mp3,.wav,.m4a" hidden onChange={e => void pick(kind, e.target)} />
                            </label>
                            {(custom || kind === "send" || kind === "receive") && <button type="button" className="ui-btn ui-btn-ghost" onClick={() => listen(kind)}>试听 / 停止</button>}
                            {custom && <button type="button" className="ui-btn ui-btn-ghost" onClick={() => { stopPreview(); resetSoundFile(kind); }}>恢复默认</button>}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}
