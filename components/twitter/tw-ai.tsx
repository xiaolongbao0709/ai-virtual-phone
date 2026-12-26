"use client";

import { useState } from "react";
import { loadApiConfigs } from "@/lib/settings-storage";
import { twitterDb as db } from "@/lib/twitter-db";
import { ensureState } from "@/lib/twitter-agent-engine";
import { newTwitterId } from "@/lib/twitter-service";
import type { TwAiSettings } from "@/lib/twitter-types";
import { cleanAiSettings, summarizeLogs, type AiTask } from "@/lib/twitter-world";
import { LoadError, PageHeader, shortTime, Skeleton, useLive, useTw } from "./tw-ui";

const TASKS: [AiTask, string][] = [["daily", "日常行为与评论"], ["dm", "私信回复"], ["birth", "生成新 NPC"]];

export function AiModelPage() {
    const { world, back } = useTw();
    const { data, error, retry } = useLive(async () => ({
        settings: (await db.agentState.get(world.id))?.ai ?? {},
        logs: (await db.aiLogs.where("worldId").equals(world.id).toArray()).sort((a, b) => b.at - a.at),
    }), [world.id]);
    if (error) return <><PageHeader onBack={back} title="AI 模型" /><LoadError retry={retry} /></>;
    if (!data) return <><PageHeader onBack={back} title="AI 模型" /><Skeleton /></>;
    const { settings, logs } = data;
    const params = cleanAiSettings(settings);
    const save = async (patch: Partial<TwAiSettings>) => {
        await ensureState(world.id);
        await db.agentState.update(world.id, { ai: { ...settings, ...patch } });
    };
    const configs = loadApiConfigs();
    const today = new Date().setHours(0, 0, 0, 0);
    return (
        <>
            <PageHeader onBack={back} title="AI 模型" sub={world.name} />
            <p className="tw-section">接口地址和密钥在 Float 的「设置」里管理，这里只选择用哪一个。</p>
            {TASKS.map(([task, label]) => (
                <div className="tw-section" key={task}>
                    <label>{label}
                        <select value={settings.tasks?.[task]?.configId ?? ""} onChange={e => void save({ tasks: { ...settings.tasks, [task]: { ...settings.tasks?.[task], configId: e.target.value } } })}>
                            <option value="">跟随角色绑定</option>
                            {configs.map(c => <option key={c.id} value={c.id}>{c.name || c.provider}</option>)}
                        </select>
                    </label>
                    <input aria-label={`${label}的模型名`} placeholder="模型名（留空用接口默认）" defaultValue={settings.tasks?.[task]?.model ?? ""} onBlur={e => void save({ tasks: { ...settings.tasks, [task]: { ...settings.tasks?.[task], model: e.target.value.trim() } } })} />
                </div>
            ))}
            <div className="tw-section"><label>温度 {params.temperature}<input type="range" min={0} max={2} step={0.05} value={params.temperature} onChange={e => void save({ temperature: Number(e.target.value) })} /></label></div>
            {([["maxTokens", "最大输出 Token"], ["timeoutSec", "超时（秒）"]] as const).map(([key, label]) => (
                <div className="tw-section" key={key}><label>{label}<input type="number" key={params[key]} defaultValue={params[key]} onBlur={e => void save({ [key]: cleanAiSettings({ [key]: e.target.value })[key] })} /></label></div>
            ))}
            <h2 className="tw-section">用量（Token 为估算值）</h2>
            {([["今天", today], ["近 7 天", today - 6 * 86_400_000]] as const).map(([label, since]) => {
                const s = summarizeLogs(logs, since);
                return <p className="tw-section" key={label}>{label}：{s.calls} 次，失败 {s.failed} 次，输入约 {s.input}，输出约 {s.output}</p>;
            })}
            {logs.slice(0, 20).map(l => <div className="tw-section" key={l.id ?? newTwitterId("l")}><small>{shortTime(l.at)} · {l.label} · {l.model} · {(l.ms / 1000).toFixed(1)} 秒{l.ok ? "" : ` · ${l.error}`}</small></div>)}
        </>
    );
}

export function MemoryAdd({ accountId }: { accountId: string }) {
    const { world } = useTw();
    const [text, setText] = useState("");
    const [important, setImportant] = useState(false);
    const add = async () => {
        await db.memories.add({ id: newTwitterId("m"), worldId: world.id, accountId, text: text.trim().slice(0, 200), importance: important ? 5 : 3, sourcePostIds: [], turnId: "manual", createdAt: Date.now() });
        setText("");
    };
    return (
        <div className="tw-section">
            <input aria-label="新记忆" placeholder="手动补充一条记忆" value={text} onChange={e => setText(e.target.value)} />
            <label><input type="checkbox" checked={important} onChange={e => setImportant(e.target.checked)} />重要</label>
            <button type="button" className="tw-btn is-small" disabled={!text.trim()} onClick={() => void add()}>添加</button>
        </div>
    );
}
