"use client";

import { useState } from "react";
import { getKeyboardAdjust, getUiScale, setKeyboardAdjust, setUiScale, uiScaleOptions, type KeyboardAdjust } from "@/lib/ui-scale";

export function UiScaleSetting() {
    const [options] = useState(() => uiScaleOptions());
    const [scale, setScale] = useState(() => getUiScale());
    const [keyboard, setKeyboard] = useState(() => getKeyboardAdjust());
    const saveKeyboard = (next: KeyboardAdjust) => { setKeyboard(next); setKeyboardAdjust(next); };
    const small = { fontSize: "calc(11px*var(--app-text-scale,1))", color: "var(--c-icon)", lineHeight: 1.4, margin: 0 };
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
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "calc(13px*var(--app-text-scale,1))", marginTop: 8 }}>
                <span style={{ color: "var(--c-text)" }}>键盘弹起</span>
                <span style={{ color: "var(--c-text-title)", fontWeight: 600 }}>{keyboard.offset > 0 ? "+" : ""}{keyboard.offset}</span>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
                {(["auto", "manual"] as const).map(mode => (
                    <button key={mode} type="button" aria-pressed={keyboard.mode === mode} className={`ui-btn ${keyboard.mode === mode ? "ui-btn-primary" : "ui-btn-outline"}`} onClick={() => saveKeyboard({ ...keyboard, mode })}>
                        {mode === "auto" ? "自动+微调" : "纯手动"}
                    </button>
                ))}
            </div>
            <input type="range" min={-300} max={400} step={5} value={keyboard.offset} aria-label="键盘弹起距离" data-ui="slider" onChange={e => saveKeyboard({ ...keyboard, offset: Number(e.target.value) })} />
            <div style={{ display: "flex", gap: 8 }}>
                {[-10, 10].map(step => (
                    <button key={step} type="button" className="ui-btn ui-btn-outline" onClick={() => saveKeyboard({ ...keyboard, offset: Math.max(-300, Math.min(400, keyboard.offset + step)) })}>
                        {step > 0 ? "抬高 10" : "降低 10"}
                    </button>
                ))}
                <button type="button" className="ui-btn ui-btn-outline" onClick={() => saveKeyboard({ mode: "auto", offset: 0 })}>恢复默认</button>
            </div>
            <input className="ui-input" placeholder="点这里试试键盘效果" style={{ width: "100%" }} />
            <p style={small}>顶部被推出屏幕就调小（可以是负数），输入框被键盘挡住就调大。“纯手动”完全按这个数值抬起。</p>
        </div>
    );
}
