import type { ReactNode } from "react";

/** 锁机页面的分组，和其他设置页用同一套样式 */
export function LockSection({ title, children }: { title?: ReactNode; children: ReactNode }) {
    return (
        <section>
            {title && <h3 className="settings-menu-section-title" style={{ marginBottom: 10 }}>{title}</h3>}
            <div className="menu-group">
                <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: "14px 16px" }}>{children}</div>
            </div>
        </section>
    );
}
