"use client";

import { CHANGELOG } from "@/lib/changelog";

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
        </div>
    );
}
