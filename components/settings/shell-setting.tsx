"use client";

import { useEffect, useState } from "react";
import { isShellOff, setShellOff } from "@/lib/shell-off";
import { BarModeChoice } from "./bar-mode-choice";

export function ShellSetting() {
    const [off, setOff] = useState(false);
    useEffect(() => { setOff(isShellOff()); }, []);
    return (
        <div>
            <h3 className="settings-menu-section-title">Screen</h3>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginTop: 8 }}>
                <div>
                    <p>全屏模式</p>
                    <p className="menu-group-desc">去掉手机外壳、灵动岛和模拟状态栏，画面铺满屏幕</p>
                </div>
                <button type="button" className={`ui-btn ${off ? "ui-btn-action" : "ui-btn-ghost"}`} aria-pressed={off} onClick={() => { setShellOff(!off); setOff(!off); }}>{off ? "已开启" : "开启"}</button>
            </div>
            {off && <BarModeChoice />}
        </div>
    );
}
