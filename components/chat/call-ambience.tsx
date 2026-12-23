"use client";

// 通话背景音：用噪声实时合成，不需要音频文件
import { useEffect, useState } from "react";

const SOUNDS = { rain: { label: "雨声", freq: 2500 }, wind: { label: "风声", freq: 400 }, cafe: { label: "低沉环境音", freq: 900 } };

export function CallAmbience() {
    const [kind, setKind] = useState<"" | keyof typeof SOUNDS>("");
    const [volume, setVolume] = useState(0.15);
    const [gain, setGain] = useState<GainNode | null>(null);

    useEffect(() => {
        if (!kind) return;
        const ctx = new AudioContext();
        void ctx.resume();
        const buffer = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
        const samples = buffer.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        const filter = ctx.createBiquadFilter();
        filter.frequency.value = SOUNDS[kind].freq;
        const node = ctx.createGain();
        source.connect(filter).connect(node).connect(ctx.destination);
        source.start();
        setGain(node);
        return () => { setGain(null); void ctx.close(); };
    }, [kind]);

    useEffect(() => { if (gain) gain.gain.value = volume; }, [gain, volume]);

    return (
        <div className="absolute left-3 top-[42%] z-[120] flex flex-col items-start gap-1 text-sm text-white">
            <select value={kind} onChange={(e) => setKind(e.target.value as "" | keyof typeof SOUNDS)} className="rounded-full bg-black/60 px-3 py-2">
                <option value="" className="text-black">背景音：关</option>
                {Object.entries(SOUNDS).map(([value, s]) => <option key={value} value={value} className="text-black">{s.label}</option>)}
            </select>
            {kind && <input type="range" min={0.02} max={0.5} step={0.02} value={volume} onChange={(e) => setVolume(Number(e.target.value))} aria-label="背景音量" className="w-24" />}
        </div>
    );
}
