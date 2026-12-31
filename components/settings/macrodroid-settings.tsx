"use client";
import { useState } from "react";
import { clearMacroLog, fireMacro, getMacro, getMacroLog, macroLink, setMacro, validMacroUrl, type MacroSetting } from "@/lib/macrodroid";
import { lockPartners } from "@/lib/app-lock";
import { MacrodroidCheckin } from "./macrodroid-checkin";

export function MacrodroidSettings({ onNotice }: { onNotice: (msg: string) => void }) {
    const [s, setS] = useState(getMacro);
    const [name, setName] = useState("");
    const [id, setId] = useState("");
    const [note, setNote] = useState("");
    const [logs, setLogs] = useState(getMacroLog);
    const [partners] = useState(() => lockPartners());
    const save = (patch: Partial<MacroSetting>) => { const next = { ...s, ...patch }; setS(next); setMacro(next); };
    const full = { width: "100%", margin: "4px 0" } as const;
    const add = () => {
        const n = name.replace(/[[\]|｜:：]/g, "").trim();
        if (!n || !/^[\w-]+$/.test(id.trim())) return onNotice("请填动作名；标识只能用字母、数字、- 和 _");
        save({ actions: [...s.actions.filter(a => a.name !== n), { name: n, id: id.trim(), note: note.trim().slice(0, 60) || undefined }] });
        setName(""); setId(""); setNote("");
    };
    const presets = [{ name: "点击文字", id: "tap" }, { name: "返回", id: "back" }, { name: "回桌面", id: "home" }, { name: "打开应用", id: "open" }];
    const addPresets = () => {
        save({ actions: [...s.actions, ...presets.filter(p => !s.actions.some(a => a.name === p.name))] });
        onNotice("已添加，请在 MacroDroid 里按同样的标识建宏");
    };
    const test = (actionId: string) => fireMacro(s.url, actionId, "测试").then(
        () => onNotice("请求已发出，请看手机有没有反应"), e => onNotice(e instanceof Error ? e.message : String(e)));

    return (
        <div className="page-menu lock-compact">
            <p className="menu-group-desc">在 MacroDroid 里新建宏：触发器选「Webhook（URL）」，动作选「UI 交互」（这一步需要给 MacroDroid 开无障碍权限）。要接收文字，先在宏里建一个名为 text 的字符串变量。</p>
            <label>Webhook 地址（不含最后的标识）
                <input className="ui-input" style={full} type="url" value={s.url} onChange={e => save({ url: e.target.value })} placeholder="https://trigger.macrodroid.com/设备ID" />
            </label>
            {s.url && !validMacroUrl(s.url) && <p role="alert" className="menu-group-desc">地址应该是 https://trigger.macrodroid.com/设备ID</p>}
            <label>允许谁使用
                <select className="ui-input" style={full} value={s.sessionId} onChange={e => save({ sessionId: e.target.value })}>
                    <option value="">不允许任何角色</option>
                    {partners.map(p => <option key={p.sessionId} value={p.sessionId}>{p.character.name}</option>)}
                </select>
            </label>
            <input className="ui-input" style={full} aria-label="动作名" value={name} onChange={e => setName(e.target.value)} placeholder="动作名，例如：打开音乐" />
            <input className="ui-input" style={full} aria-label="Webhook 标识" value={id} onChange={e => setId(e.target.value)} placeholder="标识，例如：music" />
            <input className="ui-input" style={full} aria-label="说明" value={note} onChange={e => setNote(e.target.value)} placeholder="说明（选填），告诉角色什么时候用" />
            <button type="button" className="ui-btn ui-btn-action" onClick={add}>添加动作</button>
            <button type="button" className="ui-btn ui-btn-ghost" onClick={addPresets}>添加常用操作</button>
            <p className="menu-group-desc">常用操作对应的宏：tap 用「UI 交互 → 点击 → 文本内容」填变量 text；back 是返回键；home 是回桌面；open 按 text 判断要打开哪个应用。</p>
            {s.actions.map(a => (
                <div key={a.name} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                    <span style={{ flex: 1, minWidth: 0 }}>{a.name}（{a.id}）</span>
                    <button type="button" className="ui-btn ui-btn-ghost" aria-label={`测试${a.name}`} disabled={!validMacroUrl(s.url)} onClick={() => void test(a.id)}>测试</button>
                    <button type="button" className="ui-btn ui-btn-ghost" aria-label={`删除${a.name}`} onClick={() => save({ actions: s.actions.filter(x => x !== a) })}>删除</button>
                    {validMacroUrl(s.url) && <a className="menu-group-desc" style={{ width: "100%", wordBreak: "break-all", textDecoration: "underline" }} href={macroLink(s.url, a.id, "测试")} target="_blank" rel="noreferrer">打开链接测试：{macroLink(s.url, a.id, "测试")}</a>}
                </div>
            ))}
            {/* 换角色时重新开启一次，回传规则才会跟着换 */}
            <MacrodroidCheckin characterId={partners.find(p => p.sessionId === s.sessionId)?.character.id} onNotice={onNotice}
                onEnable={() => save({ actions: [...s.actions.filter(a => a.id !== "check"), { name: "查岗", id: "check", note: "想知道对方在干什么时用" }] })}
                onDisable={() => save({ actions: s.actions.filter(a => a.id !== "check") })} />
            <label><input type="checkbox" checked={!s.auto} onChange={e => save({ auto: !e.target.checked })} /> 执行前先问我（建议保持开启）</label>
            <button type="button" className="ui-btn ui-btn-ghost" onClick={() => setLogs(getMacroLog())}>刷新记录</button>
            {logs.length > 0 && <button type="button" className="ui-btn ui-btn-ghost" onClick={() => { clearMacroLog(); setLogs([]); }}>清空记录</button>}
            {logs.map((line, i) => <p key={i} className="menu-group-desc">{line}</p>)}
            <p className="menu-group-desc">Webhook 地址相当于钥匙，不要发给别人。不要添加付款、转账、删除类的宏。</p>
        </div>
    );
}
