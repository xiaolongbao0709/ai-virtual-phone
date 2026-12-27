"use client";

import { getAppLock, type InstalledApp, type LockStatus } from "@/lib/app-lock";

type Props = { status: LockStatus; apps: InstalledApp[]; onStatus: (s: LockStatus) => void; onNotice: (msg: string) => void };

export function AppLockCheck({ status, apps, onStatus, onNotice }: Props) {
    if ((status.version ?? 1) < 5) return <p className="menu-group-desc">锁机自检需要重新打包安装 APK。</p>;
    const lock = getAppLock()!;
    const locked = status.endsAt > Date.now();
    const seen = status.seenPkg ?? "";
    const seenName = apps.find(a => a.pkg === seen)?.label ?? seen;
    const items = [
        ["无障碍权限", status.enabled],
        ["锁机服务在运行", status.running],
        ["已忽略电池优化", status.batteryOk],
        ["能读到应用列表", apps.length > 0],
    ] as const;
    const fail = (e: unknown) => onNotice(e instanceof Error ? e.message : String(e));
    const report = () => [
        status.phone,
        ...items.map(([label, ok]) => `${label}：${ok ? "是" : "否"}`),
        `模式：${status.mode === "white" ? "白名单" : "名单"}（${status.packages.length} 个）`,
        `最近识别：${seen || "无"}${status.seenAt ? ` @ ${new Date(status.seenAt).toLocaleString("zh-CN")}` : ""}`,
    ].join("\n");

    return (
        <section style={{ padding: 16, borderRadius: 20, border: "1px solid rgba(128,128,128,.22)", background: "rgba(128,128,128,.07)", display: "flex", flexDirection: "column", gap: 8 }}>
            <p>锁机自检</p>
            {items.map(([label, ok]) => <p key={label}>{ok ? "✅" : "⚠️"} {label}</p>)}
            {status.enabled && !status.running && <p className="menu-group-desc">权限开着但服务没运行：到无障碍设置里关掉再开一次。</p>}
            <p className="menu-group-desc">打开任意一个应用再回来，这里应该显示它。最近识别到：{seen ? `${seenName}（${seen}）` : "还没有"}</p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {seen && !locked && !status.packages.includes(seen) && (
                    <button type="button" className="ui-btn ui-btn-action" onClick={() => void lock.setPackages({ packages: [...status.packages, seen] }).then(onStatus, fail)}>加进名单</button>
                )}
                {!status.batteryOk && <button type="button" className="ui-btn ui-btn-ghost" onClick={() => void lock.openBattery().catch(fail)}>电池优化设置</button>}
                <button type="button" className="ui-btn ui-btn-ghost" onClick={() => void lock.openAccessibility().catch(fail)}>无障碍设置</button>
                <button type="button" className="ui-btn ui-btn-ghost" onClick={() => void navigator.clipboard.writeText(report()).then(() => onNotice("诊断信息已复制"), fail)}>复制诊断信息</button>
            </div>
        </section>
    );
}
