"use client";
import { useState } from "react";
import { isBarHidden, setBarHidden } from "@/lib/shell-off";

/** 安装包里开启全屏模式后，选择系统时间栏怎么处理 */
export function BarModeChoice() {
    const [hidden, setHidden] = useState(isBarHidden);
    const native = (window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.() === true;
    if (!native) return null;
    return (
        <div style={{ display: "flex", gap: 8, padding: "8px 0" }}>
            {([[false, "关闭时间栏"], [true, "彻底隐藏"]] as const).map(([value, label]) => (
                <button key={label} type="button" aria-pressed={hidden === value} className={`ui-btn ${hidden === value ? "ui-btn-primary" : "ui-btn-outline"}`} onClick={() => { setBarHidden(value); setHidden(value); }}>{label}</button>
            ))}
        </div>
    );
}
