"use client";
import { useEffect, useState } from "react";
import { getAgent, runAgentTask } from "@/lib/agent-control";
import { pushChatMessage } from "@/lib/chat-storage";
import { kvGet, kvSet } from "@/lib/kv-db";
import { getAppLock, lockPartners, type InstalledApp } from "@/lib/app-lock";

const LAST_KEY = "agent-control-last";
const last = (): { pkg?: string; sessionId?: string } => { try { return JSON.parse(kvGet(LAST_KEY) || "{}"); } catch { return {}; } };

export function AgentControlSettings({ onNotice }: { onNotice: (msg: string) => void }) {
    const agent = getAgent();
    const [enabled, setEnabled] = useState(false);
    const [apps, setApps] = useState<InstalledApp[]>([]);
    const [pkg, setPkg] = useState(() => last().pkg || "");
    const [sessionId, setSessionId] = useState(() => last().sessionId || "");
    const [task, setTask] = useState("");
    const [busy, setBusy] = useState(false);
    const [lines, setLines] = useState<string[]>([]);
    const partners = lockPartners();

    useEffect(() => {
        if (!agent) return;
        const refresh = () => void agent.status().then(s => setEnabled(s.enabled)).catch(() => {});
        refresh();
        document.addEventListener("visibilitychange", refresh);
        void getAppLock()?.listApps().then(r => setApps(r.apps)).catch(() => onNotice("读取应用列表失败"));
        return () => document.removeEventListener("visibilitychange", refresh);
    }, [agent, onNotice]);

    if (!agent) return null;

    const start = async () => {
        const character = partners.find(p => p.sessionId === sessionId)?.character;
        if (!character || !pkg || !task.trim()) { onNotice("请先选角色、应用并写下任务"); return; }
        kvSet(LAST_KEY, JSON.stringify({ pkg, sessionId }));
        setBusy(true);
        setLines([]);
        const log = (line: string) => setLines(prev => [...prev, line]);
        try {
            const say = await runAgentTask(character, pkg, task.trim(), log);
            log(`${character.name}：${say}`);
            // 结果发到聊天里，之后聊天时 TA 记得这件事
            pushChatMessage({ sessionId, role: "assistant", content: say });
        } catch (error) {
            log(error instanceof Error ? error.message : String(error));
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="page-menu">
            <p className="menu-group-desc">代操作：让 TA 在指定应用里帮你回消息、点按钮。屏幕文字会发给模型接口；微信、QQ 等可能把自动操作判为外挂。</p>
            {!enabled && <button type="button" className="ui-btn ui-btn-action" onClick={() => void agent.openAccessibility()}>开启「Float 代操作」权限</button>}
            <select className="ui-input" style={{ width: "100%", margin: "8px 0" }} value={sessionId} onChange={e => setSessionId(e.target.value)}>
                <option value="">选择角色</option>
                {partners.map(p => <option key={p.sessionId} value={p.sessionId}>{p.character.name}</option>)}
            </select>
            <select className="ui-input" style={{ width: "100%" }} value={pkg} onChange={e => setPkg(e.target.value)}>
                <option value="">选择应用</option>
                {apps.map(a => <option key={a.pkg} value={a.pkg}>{a.label}</option>)}
            </select>
            <textarea className="ui-textarea" style={{ width: "100%", margin: "8px 0" }} rows={3} value={task} onChange={e => setTask(e.target.value)} placeholder="例如：打开和小王的聊天，看看他说了什么，帮我回一句晚点到" />
            <button type="button" className="ui-btn ui-btn-action" disabled={busy || !enabled} onClick={() => void start()}>{busy ? "进行中…" : "开始"}</button>
            {lines.map((line, i) => <p key={i} className="menu-group-desc">{line}</p>)}
        </div>
    );
}
