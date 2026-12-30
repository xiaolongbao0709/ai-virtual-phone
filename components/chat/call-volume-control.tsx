"use client";

import { useEffect, useState } from "react";
import { getTtsVolume, setTtsVolume } from "@/lib/tts-service";

/**
 * In-app volume control for character speech during calls. iOS plays the TTS on a
 * stream the hardware volume keys don't reach, so this slider is the only way to
 * adjust it. Lives inside the CallTools panel.
 */
export function CallVolumeControl() {
    const [volume, setVolume] = useState(1);
    useEffect(() => { setVolume(getTtsVolume()); }, []);

    return (
        <label className="call-tools-row" data-ui="call-volume">
            <span>语音音量</span>
            <input type="range" min={0} max={1} step={0.01} value={volume}
                onChange={(e) => { const v = Number(e.target.value); setVolume(v); setTtsVolume(v); }} />
        </label>
    );
}
