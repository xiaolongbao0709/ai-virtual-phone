"use client";

import { useState } from "react";
import { getUiScale, setUiScale, uiScaleOptions } from "@/lib/ui-scale";

export function UiScaleSetting() {
    const [options] = useState(() => uiScaleOptions());
    const [scale, setScale] = useState(() => getUiScale());
    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "calc(13px*var(--app-text-scale,1))" }}>
                <span style={{ color: "var(--c-text)" }}>当前大小</span>
                <span style={{ color: "var(--c-text-title)", fontWeight: 600 }}>{Math.round(scale * 100)}%</span>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {options.map(o => (
                    <button key={o} type="button" aria-pressed={o === scale} className={`ui-btn ${o === scale ? "ui-btn-primary" : "ui-btn-outline"}`} onClick={() => { setScale(o); setUiScale(o); }}>
                        {Math.round(o * 100)}%
                    </button>
                ))}
            </div>
        </div>
    );
}
