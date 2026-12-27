"use client";

import { useState, type CSSProperties } from "react";
import { getAppLock, lockPartners, partnerLines, partnerLook, shrinkImage, type LockStatus } from "@/lib/app-lock";
import { getTaLock, setTaLock } from "@/lib/lock-directive";

type Props = { status: LockStatus; onStatus: (s: LockStatus) => void; onNotice: (msg: string) => void };
const card: CSSProperties = { padding: 16, borderRadius: 20, border: "1px solid rgba(128,128,128,.22)", background: "rgba(128,128,128,.07)", display: "flex", flexDirection: "column", gap: 10 };
const row: CSSProperties = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" };
const chip = (on: boolean) => `ui-btn ${on ? "ui-btn-action" : "ui-btn-ghost"}`;
const toTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const fromTime = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m || 0; };
const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);

function PartnerSelect({ value, onChange, none }: { value: string; onChange: (v: string) => void; none: string }) {
    const [partners] = useState(lockPartners);
    return (
        <select className="ui-select" value={value} onChange={e => onChange(e.target.value)}>
            <option value="">{none}</option>
            {partners.map(p => <option key={p.sessionId} value={p.sessionId}>{p.character.name}</option>)}
        </select>
    );
}

function Schedule({ status, onStatus, onNotice }: Props) {
    const [form, setForm] = useState(status.schedule!);
    const [busy, setBusy] = useState(false);
    const locked = status.endsAt > Date.now();
    const save = async (enabled: boolean) => {
        setBusy(true);
        try {
            const look = await partnerLook(form.sessionId);
            const length = (form.end - form.start + 1440) % 1440;
            if (enabled && form.sessionId) {
                try { look.lines = await partnerLines(form.sessionId, length, "按定时作息放下手机"); }
                catch (e) { onNotice(`台词没写成，先用默认的：${errorText(e)}`); }
            }
            const next = await getAppLock()!.setSchedule({ ...form, ...look, enabled });
            setForm(next.schedule!);
            onStatus(next);
            onNotice(enabled ? "定时锁机已开启" : "定时锁机已关闭");
        } catch (e) { onNotice(errorText(e)); }
        finally { setBusy(false); }
    };
    return (
        <section style={card}>
            <p>定时锁机（{status.schedule!.enabled ? `已开启 ${toTime(status.schedule!.start)}–${toTime(status.schedule!.end)}` : "未开启"}）</p>
            <div style={row}>
                <input className="ui-input" type="time" style={{ width: 120 }} value={toTime(form.start)} onChange={e => setForm({ ...form, start: fromTime(e.target.value) })} />
                到
                <input className="ui-input" type="time" style={{ width: 120 }} value={toTime(form.end)} onChange={e => setForm({ ...form, end: fromTime(e.target.value) })} />
            </div>
            <div style={row}>
                {["日", "一", "二", "三", "四", "五", "六"].map((d, i) => (
                    <button key={d} type="button" aria-pressed={!!(form.days & (1 << i))} className={chip(!!(form.days & (1 << i)))} onClick={() => setForm({ ...form, days: form.days ^ (1 << i) })}>{d}</button>
                ))}
            </div>
            <PartnerSelect value={form.sessionId} none="不绑定角色" onChange={sessionId => setForm({ ...form, sessionId })} />
            <div style={row}>
                <button type="button" className="ui-btn ui-btn-action" disabled={busy || locked || !form.days} onClick={() => void save(true)}>{busy ? "保存中…" : "保存并开启"}</button>
                {status.schedule!.enabled && <button type="button" className="ui-btn ui-btn-ghost" disabled={busy || locked} onClick={() => void save(false)}>关闭定时</button>}
            </div>
            <p className="menu-group-desc">星期按开始时间那天算，可以跨零点，最长 12 小时。如果现在就在时段里，保存后立刻锁定。</p>
        </section>
    );
}

function TaLock({ onNotice }: Props) {
    const [setting, setSetting] = useState(getTaLock);
    const update = (next: typeof setting) => { setSetting(next); setTaLock(next); };
    return (
        <section style={card}>
            <p>允许 TA 主动锁我</p>
            <PartnerSelect value={setting.sessionId} none="关闭" onChange={sessionId => { update({ ...setting, sessionId }); onNotice(sessionId ? "已允许 TA 在聊天里锁机" : "已关闭"); }} />
            {setting.sessionId && <div style={row}>单次最多
                {[15, 30, 60, 120].map(m => <button key={m} type="button" aria-pressed={setting.maxMinutes === m} className={chip(setting.maxMinutes === m)} onClick={() => update({ ...setting, maxMinutes: m })}>{m} 分</button>)}
            </div>}
            <p className="menu-group-desc">只在和 TA 的私聊里生效。提前解除后 30 分钟内 TA 不能再锁。</p>
        </section>
    );
}

function Style({ status, onStatus, onNotice }: Props) {
    const style = status.style!;
    const apply = async (patch: Partial<typeof style> & { photo?: string }) => {
        try { onStatus(await getAppLock()!.setStyle({ ...style, ...patch })); }
        catch (e) { onNotice(errorText(e)); }
    };
    const pick = async (file?: File) => {
        if (!file) return;
        const url = URL.createObjectURL(file);
        const photo = await shrinkImage(url, 1600);
        URL.revokeObjectURL(url);
        if (photo) await apply({ theme: "photo", photo });
        else onNotice("这张图片读不出来");
    };
    return (
        <section style={card}>
            <p>锁屏样式</p>
            <div style={row}>
                {[["purple", "夜紫"], ["ocean", "深海"], ["forest", "森林"], ["black", "纯黑"]].map(([id, label]) => (
                    <button key={id} type="button" aria-pressed={style.theme === id} className={chip(style.theme === id)} onClick={() => void apply({ theme: id })}>{label}</button>
                ))}
                <label className={chip(style.theme === "photo")}>用照片
                    <input type="file" accept="image/*" hidden onChange={e => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
                </label>
            </div>
            <div style={row}>文字大小
                {[[0.85, "小"], [1, "标准"], [1.15, "大"], [1.3, "特大"]].map(([v, label]) => {
                    const on = Math.abs(style.textScale - Number(v)) < .01;
                    return <button key={v} type="button" aria-pressed={on} className={chip(on)} onClick={() => void apply({ textScale: Number(v) })}>{label}</button>;
                })}
            </div>
        </section>
    );
}

function Stats({ status }: Props) {
    const history = status.history ?? [];
    const minutes = (list: typeof history) => Math.round(list.reduce((sum, h) => sum + (h.end - h.start), 0) / 60_000);
    const week = Array.from({ length: 7 }, (_, i) => {
        const day = new Date();
        day.setDate(day.getDate() - 6 + i);
        return { label: `${day.getMonth() + 1}/${day.getDate()}`, value: minutes(history.filter(h => new Date(h.start).toDateString() === day.toDateString())) };
    });
    const max = Math.max(1, ...week.map(d => d.value));
    const done = history.filter(h => h.completed).length;
    return (
        <section style={card}>
            <p>专注记录</p>
            <p className="menu-group-desc">今天 {week[6].value} 分钟 · 累计 {minutes(history)} 分钟 · 坚持到底 {done}/{history.length} 次</p>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 110 }}>
                {week.map(d => (
                    <div key={d.label} style={{ flex: 1, textAlign: "center", fontSize: 10 }}>
                        <div>{d.value || ""}</div>
                        <div style={{ height: Math.max(3, d.value / max * 70), borderRadius: 6, background: "#f0a6b8" }} />
                        <div style={{ opacity: .6 }}>{d.label}</div>
                    </div>
                ))}
            </div>
            {history.slice(-10).reverse().map(h => (
                <div key={h.start} style={{ fontSize: 12, display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <span>{new Date(h.start).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}{h.source === "schedule" ? " · 定时" : h.source === "pomodoro" ? " · 番茄钟" : ""}</span>
                    <span>{minutes([h])} 分 · 拦 {h.attempts} 次 · {h.completed ? "完成" : "提前解除"}</span>
                </div>
            ))}
        </section>
    );
}

export function AppLockExtras(props: Props) {
    if ((props.status.version ?? 1) < 3) return <p className="menu-group-desc">定时锁机、锁屏样式和专注记录需要重新打包安装 APK。</p>;
    return <><Schedule {...props} /><TaLock {...props} /><Style {...props} /><Stats {...props} /></>;
}
