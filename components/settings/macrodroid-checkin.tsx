"use client";
// 查岗：角色触发 check 宏 → 手机把数据传进现实桥收件箱 → 按规则发到聊天并让角色回话
import { useState } from "react";
import { kvGet, kvSet } from "@/lib/kv-db";
import { bridgeConnection, loadBridgeRules, saveBridgeRules } from "@/lib/reality-bridge/storage";
import { CLOUD_BACKUP_BUCKET, normalizeBackupUrl } from "@/lib/cloud-backup/config";

const RULE_ID = "macrodroid-checkin";
const TYPE = "查岗";

export function MacrodroidCheckin({ characterId, onEnable, onDisable, onNotice }: { characterId?: string; onEnable: () => void; onDisable: () => void; onNotice: (msg: string) => void }) {
    const [on, setOn] = useState(() => loadBridgeRules().some(r => r.id === RULE_ID && r.enabled));
    const [{ config, ready }] = useState(bridgeConnection);
    const others = () => loadBridgeRules().filter(r => r.id !== RULE_ID);

    const toggle = (next: boolean) => {
        if (next && !characterId) return onNotice("请先在上面选择允许使用的角色");
        saveBridgeRules(next ? [...others(), {
            id: RULE_ID, name: "MacroDroid 查岗回传", matchType: TYPE, enabled: true,
            process: { mode: "template", template: "【查岗结果】{payload}（直接按结果回应，不要再次查岗）" },
            actions: { chat: { characterId: characterId!, role: "system", requestReply: true } },
            cooldownMinutes: 5, createdAt: new Date().toISOString(),
        }] : others());
        if (next) onEnable(); else onDisable();
        setOn(next);
    };
    const [time, setTime] = useState(() => kvGet("macrodroid-check-time") === "1");
    const [screen, setScreen] = useState(() => kvGet("macrodroid-check-screen") === "1");
    const body = [
        "前台应用：{fg_app_name}，电量：{battery}%，时间：{datetime}",
        time ? "今日已熄屏累计亮屏：{v=screen_sec} 秒" : "",
        screen ? "屏幕文字：{v=screen_text}" : "",
    ].filter(Boolean).join("\n");
    const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => onNotice("已复制"), () => onNotice("复制失败"));
    const rows = [
        ["请求地址", `${normalizeBackupUrl(config.url)}/storage/v1/object/${CLOUD_BACKUP_BUCKET}/bridge-inbox/check-{system_time_ms}.json`],
        ["头部 Authorization 的值", `Bearer ${config.key}`],
        ["请求体（纯文本）", body],
    ];

    return (
        <>
            <label><input type="checkbox" checked={on} disabled={!ready && !on} onChange={e => toggle(e.target.checked)} /> 开启查岗（查到的内容会发给模型）</label>
            {!ready && <p className="menu-group-desc">查岗要用现实桥接收数据，请先配置云备份。</p>}
            {on && ready && <>
                <label><input type="checkbox" checked={time} onChange={e => { setTime(e.target.checked); kvSet("macrodroid-check-time", e.target.checked ? "1" : ""); }} /> 带上亮屏时长</label>
                {time && <p className="menu-group-desc">建整数变量 on_at、screen_sec（全局）。宏一：屏幕打开时 on_at = {"{system_time}"}。宏二：屏幕关闭时 screen_sec = screen_sec + {"{system_time}"} - on_at。宏三：每天 0 点 screen_sec = 0。改完重新复制请求体。</p>}
                <label><input type="checkbox" checked={screen} onChange={e => { setScreen(e.target.checked); kvSet("macrodroid-check-screen", e.target.checked ? "1" : ""); }} /> 带上屏幕文字</label>
                {screen && <p className="menu-group-desc">在 HTTP 请求前加动作「读取屏幕内容」，存到字符串变量 screen_text。屏幕上的聊天、验证码等也会发给模型，介意就别开。改完重新复制请求体。</p>}
                <p className="menu-group-desc">在 MacroDroid 建宏：触发器 Webhook，标识 check；动作「HTTP 请求」，方法 POST，按下面三项填写。密钥不要发给别人。</p>
                {rows.map(([label, value]) => <button key={label} type="button" className="ui-btn ui-btn-outline" onClick={() => copy(value)}>复制{label}</button>)}
            </>}
        </>
    );
}
