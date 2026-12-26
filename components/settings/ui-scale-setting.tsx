"use client";

import { useEffect, useState } from "react";
import { getUiScale, setUiScale, uiScaleOptions, uiScaleSupported } from "@/lib/ui-scale";

export function UiScaleSetting() {
    const [options, setOptions] = useState<number[]>([]);
    const [scale, setScale] = useState(1);
    useEffect(() => {
        if (!uiScaleSupported()) return;
        setOptions(uiScaleOptions());
        setScale(getUiScale());
    }, []);
    if (!options.length) return null;
    return (
        <div>
            <h3 className="settings-menu-section-title">Display</h3>
            <p className="menu-group-desc">界面大小（当前 {Math.round(scale * 100)}%）</p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
                {options.map(o => (
                    <button key={o} type="button" aria-pressed={o === scale} className={`ui-btn ${o === scale ? "ui-btn-action" : "ui-btn-ghost"}`} onClick={() => { setScale(o); setUiScale(o); }}>
                        {Math.round(o * 100)}%
                    </button>
                ))}
            </div>
        </div>
    );
}
