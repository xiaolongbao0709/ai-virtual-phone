"use client";

import { CHANGELOG } from "@/lib/changelog";
import { keyboardSnapshot, readScreen } from "@/lib/screen-diag";

/** 往期更新公告，最新的默认展开 */
export function ChangelogPage() {
    return (
        <div className="page-menu" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {CHANGELOG.map((entry, i) => (
                <details key={entry.version} open={i === 0} style={{ padding: "14px 16px", borderRadius: 20, border: "1px solid rgba(128,128,128,.22)", background: "rgba(128,128,128,.07)" }}>
                    <summary style={{ cursor: "pointer" }}>
                        <strong>{entry.title}</strong> <small style={{ opacity: .6 }}>{entry.version}{i === 0 && " · 当前版本"}</small>
                    </summary>
                    <ul style={{ paddingLeft: 18, marginTop: 8, listStyle: "disc" }}>{entry.items.map(item => <li key={item}>{item}</li>)}</ul>
                </details>
            ))}
            <div style={{ fontSize: 12, opacity: .6, userSelect: "text" }}>
                <p>屏幕诊断（页面上移时把这里截图）</p>
                <p>现在：{typeof window === "undefined" ? "" : readScreen()}</p>
                <p>上次打开键盘时：{keyboardSnapshot || "还没记录，先去任意输入框打一下字再回来"}</p>
            </div>
        </div>
    );
}
