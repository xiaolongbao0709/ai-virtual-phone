"use client";

import type { TwMemory } from "@/lib/twitter-types";
import { twitterDb as db } from "@/lib/twitter-db";
import { MemoryAdd } from "./tw-ai";
import { useState } from "react";
import { Archive, Moon, RotateCcw, Trash2 } from "lucide-react";
import { deleteMemory, ensureState, setAgentStatus, updateAgentSettings, usageToday } from "@/lib/twitter-agent-engine";
import { nudgeWorld, resolveTwitterApi } from "@/lib/twitter-agent-service";
import { loadActionLog, loadAgentDetail, loadAgents } from "@/lib/twitter-queries";
import { twitterDb } from "@/lib/twitter-db";
import { TwitterError } from "@/lib/twitter-service";
import type { TwAction, TwAgentStatus } from "@/lib/twitter-types";
import { Avatar, Empty, LoadError, PageHeader, SheetItem, shortTime, Skeleton, useLive, useTw } from "./tw-ui";

const STATUS: Record<TwAgentStatus, string> = { active: "活跃", dormant: "休眠", archived: "已归档" };
const VERB: Record<TwAction["type"], string> = { post: "发推", reply: "回复", quote: "引用", like: "点赞", repost: "转发", follow: "关注", unfollow: "取消关注", vote: "投票", status: "改简介", join: "加入社区", dm: "发私信" };

function actionLine(a: TwAction): string {
    const what = `${VERB[a.type] ?? "未知动作"}${a.text ? `：${a.text.slice(0, 50)}` : ""}`;
    return a.status === "pending" ? "正在酝酿" : a.status === "rejected" ? `${what}（未执行，${a.reason}）` : what;
}

function useNudge() {
    const { world, toast } = useTw();
    const [busy, setBusy] = useState(false);
    const nudge = async () => {
        if (busy) return;
        setBusy(true);
        try {
            const { turn } = await nudgeWorld(world);
            toast(turn === "birth" ? "有新人来了" : turn ? "他们有动静了，稍后会出现在时间线" : "今天的次数已经用完");
        } catch (e) { toast((e as Error).message.slice(0, 80)); }
        finally { setBusy(false); }
    };
    return { busy, nudge };
}

export function AiPage() {
    const { world, back, push } = useTw();
    const { busy, nudge } = useNudge();
    const { data, error, retry } = useLive(async () => ({
        state: await twitterDb.agentState.get(world.id) ?? null,
        used: await usageToday(world.id),
        log: await loadActionLog(world.id),
    }), [world.id]);
    const [draft, setDraft] = useState<{ dailyCalls?: number; npcTarget?: number }>({});
    const api = resolveTwitterApi(world.characterId);
    if (error) return <><PageHeader title="AI 行为" onBack={back} /><LoadError retry={retry} /></>;
    if (!data) return <><PageHeader title="AI 行为" onBack={back} /><Skeleton /></>;
    if (!data.state) { void ensureState(world.id); return <><PageHeader title="AI 行为" onBack={back} /><Skeleton /></>; }
    const { state, used, log } = data;
    const slider = (key: "dailyCalls" | "npcTarget", label: string, max: number, step: number, unit: string, hint: string) => {
        const value = draft[key] ?? state[key];
        const commit = () => { if (draft[key] !== undefined) void updateAgentSettings(world.id, { [key]: draft[key] }).then(() => setDraft(d => ({ ...d, [key]: undefined }))); };
        return (
            <label className="tw-range"><span><b>{label}</b><output>{value} {unit}</output></span>
                <input type="range" min={0} max={max} step={step} value={value} onChange={e => setDraft(d => ({ ...d, [key]: Number(e.target.value) }))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
                <small>{hint}</small></label>
        );
    };
    return (
        <>
            <PageHeader title="AI 行为" sub={world.name} onBack={back} />
            <button type="button" className="tw-trend" onClick={() => push({ page: "model" })}><b>AI 模型与用量</b></button>
            <button type="button" className="tw-setting tw-toggle" role="switch" aria-checked={state.enabled} onClick={() => void updateAgentSettings(world.id, { enabled: !state.enabled })}>
                <span><b>让大家自己活动</b><small>Float 打开时，Char 和 NPC 会自己刷推、发言和互动</small></span><i />
            </button>
            {slider("dailyCalls", "每天最多调用 AI", 100, 5, "次", `今天已用 ${used} 次。其中约三成会留给回应你。`)}
            {slider("npcTarget", "NPC 人数", 30, 1, "人", "先来几位，之后每天陆续增加，直到这个数。")}
            <p className="tw-hint">{api ? `使用 ${api.name || api.provider} 的 ${api.defaultModel}，跟随角色在 Float 里的 API 绑定。` : "还没有可用的 AI 接口。请先到 Float 的「设置」里配置 API，大家才能活动。"}</p>
            {state.lastError && <p className="tw-hint tw-form-error" role="alert">上次调用失败：{state.lastError.slice(0, 160)}</p>}
            <div className="tw-pad"><button type="button" className="tw-btn is-wide" disabled={busy || !api || used >= state.dailyCalls} onClick={() => void nudge()}>{busy ? "他们正在刷推" : used >= state.dailyCalls ? "今天的次数已用完" : "现在活动一轮（用 1 次）"}</button></div>
            <h2 className="tw-section">最近的行为</h2>
            {!log.length ? <p className="tw-hint">还没有人活动过。</p> : log.map(({ action, account }) => account && (
                <button type="button" className="tw-log" key={action.id} data-status={action.status} onClick={() => push({ page: "agent", id: account.id })}>
                    <Avatar account={account} size={28} /><span><b>{account.name}</b><small>{actionLine(action)}</small></span><time>{action.status === "pending" ? "" : shortTime(action.runAt)}</time>
                </button>
            ))}
        </>
    );
}

export function NpcsPage() {
    const { world, back, push } = useTw();
    const { busy, nudge } = useNudge();
    const { data, error, retry } = useLive(() => loadAgents(world.id), [world.id]);
    return (
        <>
            <PageHeader title="世界里的人" sub={data ? `${data.filter(r => r.agent.status === "active").length} 人活跃，共 ${data.length} 人` : undefined} onBack={back} />
            {error ? <LoadError retry={retry} /> : !data ? <Skeleton /> : !data.length
                ? <Empty title="还没有别人" text="配置好 AI 接口后，会先来几位各有性格的人，并一直留在这个世界里。" action={<button type="button" className="tw-btn" disabled={busy} onClick={() => void nudge()}>{busy ? "正在赶来" : "请他们来（用 1 次调用）"}</button>} />
                : data.map(({ agent, account }) => (
                    <div className="tw-person" key={account.id} data-quiet={agent.status !== "active" || undefined}>
                        <button type="button" onClick={() => push({ page: "agent", id: account.id })}><Avatar account={account} /><span><b>{account.name}</b><small>@{account.handle}{agent.job ? `，${agent.job}` : ""}</small></span></button>
                        {agent.status !== "active" && <small>{STATUS[agent.status]}</small>}
                    </div>
                ))}
        </>
    );
}

const warmth = (n: number) => n >= 60 ? "很亲近" : n >= 25 ? "有好感" : n > -15 ? "普通" : n > -50 ? "有点反感" : "很反感";

function RelationLog({ worldId, id }: { worldId: string; id: string }) {
    const { data, error, retry } = useLive(async () => {
        const rows = await db.relationHistory.where("worldId").equals(worldId).filter(c => c.fromId === id).toArray();
        const recent = rows.sort((a, b) => b.createdAt - a.createdAt).slice(0, 20);
        const people = await db.accounts.bulkGet(recent.map(c => c.toId));
        return recent.map((c, i) => ({ ...c, name: people[i]?.name ?? "已删除账号" }));
    }, [worldId, id]);
    if (error) return <LoadError retry={retry} />;
    if (!data) return <Skeleton />;
    if (!data.length) return <p className="tw-hint">关系还没有发生过变化。</p>;
    return <>{data.map(c => <div className="tw-log" key={c.id}><span><b>{c.delta > 0 ? "更亲近" : c.delta < 0 ? "更疏远" : "有新看法"}：{c.name}</b><small>{c.reason}</small></span><time>{shortTime(c.createdAt)}</time></div>)}</>;
}

function MemoryList({ memories }: { memories: TwMemory[] }) {
    const { push, run } = useTw();
    const [byImportance, setByImportance] = useState(false);
    const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
    if (!memories.length) return <p className="tw-hint">还没有值得记住的事。</p>;
    const rows = byImportance ? [...memories].sort((a, b) => b.importance - a.importance || b.createdAt - a.createdAt) : memories;
    const save = async () => {
        const text = editing?.text.trim();
        if (editing && text && await run(() => db.memories.update(editing.id, { text }), "记忆已更新")) setEditing(null);
    };
    return (
        <>
            <div className="tw-inline tw-pad"><button type="button" className="tw-btn is-ghost is-small" onClick={() => setByImportance(v => !v)}>{byImportance ? "改按默认顺序" : "按重要度排序"}</button></div>
            {rows.map(m => editing?.id === m.id ? (
                <div className="tw-list-new" key={m.id}><input aria-label="修改记忆" autoFocus maxLength={200} value={editing.text} onChange={e => setEditing({ id: m.id, text: e.target.value })} /><button type="button" className="tw-btn is-small" disabled={!editing.text.trim()} onClick={() => void save()}>保存</button><button type="button" className="tw-btn is-ghost is-small" onClick={() => setEditing(null)}>取消</button></div>
            ) : (
                <div className="tw-memory" key={m.id}><p>{m.text}<small>{shortTime(m.createdAt)}{m.sourcePostIds[0] && <button type="button" className="tw-link" onClick={() => push({ page: "thread", id: m.sourcePostIds[0] })}>看来源</button>}<button type="button" className="tw-link" onClick={() => setEditing({ id: m.id, text: m.text })}>修改</button></small></p>
                    <button type="button" className="tw-icon-btn" aria-label="删除这条记忆" onClick={() => void run(() => deleteMemory(m.id), "已忘记")}><Trash2 size={17} /></button></div>
            ))}
        </>
    );
}

export function AgentPage({ id }: { id: string }) {
    const { back, push, openSheet, closeSheet, run, accounts, world } = useTw();
    const { data, error, retry } = useLive(() => loadAgentDetail(id), [id]);
    if (error) return <><PageHeader title="人物" onBack={back} /><LoadError retry={retry} /></>;
    if (data === undefined) return <><PageHeader title="人物" onBack={back} /><Skeleton /></>;
    if (data === null) return <><PageHeader title="人物" onBack={back} /><Empty title={id === accounts.char.id ? `${accounts.char.name} 还没开始活动` : "没有这个人的资料"} text={id === accounts.char.id ? "TA 第一次刷推之后，这里会有 TA 的记忆和对别人的看法。" : undefined} /></>;
    const { agent, account, relations, memories, actions } = data;
    const change = (status: TwAgentStatus, done: string) => { closeSheet(); void run(() => setAgentStatus(id, status), done); };
    const fact = (label: string, value?: string) => value ? <div><dt>{label}</dt><dd>{value}</dd></div> : null;
    return (
        <>
            <PageHeader title={account.name} sub={`@${account.handle}，${STATUS[agent.status]}`} onBack={back} right={<button type="button" className="tw-btn is-ghost is-small" onClick={() => push({ page: "profile", id })}>看主页</button>} />
            {agent.kind === "npc" ? (
                <dl className="tw-facts">
                    {fact("身份", [agent.age, agent.job].filter(Boolean).join("，"))}{fact("性格", agent.persona)}{fact("经历", agent.background)}
                    {fact("兴趣", agent.interests?.join("、"))}{fact("说话方式", agent.voice)}{fact("习惯", agent.habits)}
                </dl>
            ) : <p className="tw-hint">{account.name} 的人设来自 Float 的角色卡，在「角色」里修改后会立即生效。</p>}
            {agent.kind === "npc" && <div className="tw-inline tw-pad">
                {agent.status !== "active" && <button type="button" className="tw-btn is-ghost is-small" onClick={() => change("active", "已唤醒")}><RotateCcw size={14} />唤醒</button>}
                {agent.status === "active" && <button type="button" className="tw-btn is-ghost is-small" onClick={() => change("dormant", "已休眠")}><Moon size={14} />休眠</button>}
                {agent.status !== "archived" && <button type="button" className="tw-btn is-ghost is-small" onClick={() => openSheet(<SheetItem icon={<Archive size={20} />} hint="不再活动，以前的推文、关系和记忆都会保留，随时可以唤醒" onClick={() => change("archived", "已归档")}>归档 {account.name}</SheetItem>)}><Archive size={14} />归档</button>}
            </div>}
            <h2 className="tw-section">对别人的看法</h2>
            {!relations.length ? <p className="tw-hint">还没有形成明确的看法。</p> : relations.map(({ relation, account: other, reason }) => (
                <div className="tw-person" key={other.id}><button type="button" onClick={() => push({ page: "profile", id: other.id })}><Avatar account={other} size={36} /><span><b>{other.name}</b><small>{[relation.label, warmth(relation.affinity)].filter(Boolean).join("，")}{reason ? `：${reason}` : ""}</small></span></button></div>
            ))}
            <h2 className="tw-section">关系变化</h2>
            <RelationLog worldId={world.id} id={id} />
            <h2 className="tw-section">记忆</h2>
            <MemoryAdd accountId={id} />
            <MemoryList memories={memories} />
            <h2 className="tw-section">最近的行为</h2>
            {!actions.length ? <p className="tw-hint">还没有活动记录。</p> : actions.map(a => <div className="tw-log" key={a.id} data-status={a.status}><span><small>{actionLine(a)}</small></span><time>{a.status === "pending" ? "" : shortTime(a.runAt)}</time></div>)}
        </>
    );
}
