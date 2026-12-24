// lib/twitter-agent-service.ts
// 把 AI 引擎接到 Float：用角色绑定的 API、实时读角色卡、由后台心跳驱动。
// Float 打开时运行；关闭期间不运行。

import { bgSetInterval } from "./bg-timer";
import { buzzWave, trickle, type BuzzResult } from "./twitter-buzz";
import { loadCharacters } from "./character-storage";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity } from "./settings-storage";
import type { ApiConfig } from "./settings-types";
import { simpleLLMCallPreferStream } from "./simple-llm-stream";
import { ensureState, tickWorld, type EngineDeps, type TickResult } from "./twitter-agent-engine";
import { listWorlds } from "./twitter-queries";
import type { TwAiLog, TwWorld } from "./twitter-types";
import { twitterDb } from "./twitter-db";
import { newTwitterId } from "./twitter-service";
import { cleanAiSettings, redact, taskOfLabel } from "./twitter-world";
import { estimateMessagesTokens, estimateTokens } from "./token-counter";

const TICK_MS = 20_000;

let stopTimer: (() => void) | null = null;
let busy = false;
let foreground = false;

export const setTwitterForeground = (on: boolean) => { foreground = on; };

export function resolveTwitterApi(characterId: string): ApiConfig | null {
    const slot = resolveBinding(loadBindingConfig(), characterId);
    return loadApiConfigs().find(c => c.id === slot.apiConfigId) ?? null;
}

/** 记日志失败不能影响角色活动；每个世界保留最近 500 条 */
async function logCall(row: TwAiLog): Promise<void> {
    try {
        await twitterDb.aiLogs.add(row);
        const rows = await twitterDb.aiLogs.where("worldId").equals(row.worldId).toArray();
        if (rows.length > 500) await twitterDb.aiLogs.bulkDelete(rows.sort((a, b) => a.at - b.at).slice(0, rows.length - 500).map(r => r.id));
    } catch (e) { console.warn("[Twitter] log failed", e); }
}

function makeDeps(world: TwWorld, api: ApiConfig): EngineDeps {
    return {
        llm: async (input, label, maxTokens) => {
            const lore = (await twitterDb.worlds.get(world.id))?.lore?.trim();
            const activities = (await twitterDb.communities.where("worldId").equals(world.id).toArray()).flatMap(c => c.activity && c.activity.endsAt > Date.now() ? [`社区「${c.name}」正在办活动：${c.activity.title}`] : []);
            const background = [lore && `# 本世界的世界观（所有内容都要符合）\n${lore}`, activities.length && `# 社区活动（感兴趣才参与）\n${activities.join("\n")}`].filter(Boolean).join("\n\n");
            const messages: typeof input = background ? [{ role: "system", content: background }, ...input] : input;
            const settings = (await twitterDb.agentState.get(world.id))?.ai ?? {};
            const choice = settings.tasks?.[taskOfLabel(label)];
            const base = loadApiConfigs().find(c => c.id === choice?.configId) ?? api;
            const config = choice?.model ? { ...base, defaultModel: choice.model } : base;
            const params = cleanAiSettings(settings);
            const abort = new AbortController();
            const timer = setTimeout(() => abort.abort(), params.timeoutSec * 1000);
            const started = Date.now();
            let output = "", error = "";
            try {
                const result = await simpleLLMCallPreferStream(config, messages, { label, max_tokens: Math.min(maxTokens, params.maxTokens), temperature: params.temperature, signal: abort.signal });
                if (!result.content) throw new Error(abort.signal.aborted ? "模型响应超时" : result.error || "模型没有返回内容");
                return output = result.content;
            } catch (e) {
                error = redact(e instanceof Error ? e.message : String(e), config.apiKey);
                throw new Error(error);
            } finally {
                clearTimeout(timer);
                // 日志只记用量，不存提示词和回复内容，避免私信和密钥落进日志
                await logCall({ id: newTwitterId("l"), worldId: world.id, at: started, label, model: config.defaultModel, ms: Date.now() - started, input: estimateMessagesTokens(messages), output: estimateTokens(output), ok: !error, ...(error ? { error } : {}) });
            }
        },
        char: () => {
            const character = loadCharacters().find(c => c.id === world.characterId);
            if (!character) return null;
            const identity = resolveUserIdentity(world.characterId);
            return { persona: [character.persona, character.personality && `性格：${character.personality}`].filter(Boolean).join("\n"), userBio: identity?.bio };
        },
    };
}

/** 同一时间只有一个标签页在推进世界 */
async function exclusive<T>(job: () => Promise<T>): Promise<T | null> {
    if (busy) return null;
    busy = true;
    try {
        if (typeof navigator === "undefined" || !navigator.locks) return await job();
        return await navigator.locks.request("float-twitter-agents", { ifAvailable: true }, lock => lock ? job() : null);
    } finally { busy = false; }
}

async function tick(): Promise<void> {
    await exclusive(async () => {
        for (const world of await listWorlds()) {
            if ((await ensureState(world.id)).enabled) await trickle(world);
            const api = resolveTwitterApi(world.characterId);
            if (api) await tickWorld(world, makeDeps(world, api), { foreground });
        }
    });
}
const safeTick = () => { void tick().catch(e => console.warn("[Twitter] agent tick failed", e)); };

/** 设置页的「现在活动一轮」 */
export async function nudgeWorld(world: TwWorld): Promise<TickResult> {
    const api = resolveTwitterApi(world.characterId);
    if (!api) throw new Error("还没有可用的 AI 接口，请先在 Float 的「设置」里配置 API");
    const result = await exclusive(() => tickWorld(world, makeDeps(world, api), { foreground, force: true }));
    if (!result) throw new Error("他们正在活动，稍等一下再试");
    if (result.error) throw new Error(result.error);
    return result;
}

/** 发推后和「来一波互动」按钮：用户主动触发，评论调用 1 次模型，不占每日额度 */
export function buzzPost(world: TwWorld, postId: string): Promise<BuzzResult> {
    const api = resolveTwitterApi(world.characterId);
    return buzzWave(world, postId, api ? messages => makeDeps(world, api).llm(messages, "Twitter 评论区", 4000) : null);
}

export function startTwitterAgentService(): void {
    if (typeof window === "undefined" || stopTimer) return;
    stopTimer = bgSetInterval(safeTick, TICK_MS);
}
export function stopTwitterAgentService(): void { stopTimer?.(); stopTimer = null; }
