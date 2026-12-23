// lib/twitter-agent-service.ts
// 把 AI 引擎接到 Float：用角色绑定的 API、实时读角色卡、由后台心跳驱动。
// Float 打开时运行；关闭期间不运行。

import { bgSetInterval } from "./bg-timer";
import { loadCharacters } from "./character-storage";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity } from "./settings-storage";
import type { ApiConfig } from "./settings-types";
import { simpleLLMCallPreferStream } from "./simple-llm-stream";
import { ensureState, tickWorld, type EngineDeps, type TickResult } from "./twitter-agent-engine";
import { listWorlds } from "./twitter-queries";
import type { TwWorld } from "./twitter-types";

const TICK_MS = 20_000;
const CALL_TIMEOUT_MS = 180_000;

let stopTimer: (() => void) | null = null;
let busy = false;
let foreground = false;

export const setTwitterForeground = (on: boolean) => { foreground = on; };

export function resolveTwitterApi(characterId: string): ApiConfig | null {
    const slot = resolveBinding(loadBindingConfig(), characterId);
    return loadApiConfigs().find(c => c.id === slot.apiConfigId) ?? null;
}

function makeDeps(world: TwWorld, api: ApiConfig): EngineDeps {
    return {
        llm: async (messages, label, maxTokens) => {
            const abort = new AbortController();
            const timer = setTimeout(() => abort.abort(), CALL_TIMEOUT_MS);
            try {
                const result = await simpleLLMCallPreferStream(api, messages, { label, max_tokens: maxTokens, temperature: 0.95, signal: abort.signal });
                if (!result.content) throw new Error(abort.signal.aborted ? "模型响应超时" : result.error || "模型没有返回内容");
                return result.content;
            } finally { clearTimeout(timer); }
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
            await ensureState(world.id);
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

export function startTwitterAgentService(): void {
    if (typeof window === "undefined" || stopTimer) return;
    stopTimer = bgSetInterval(safeTick, TICK_MS);
}
export function stopTwitterAgentService(): void { stopTimer?.(); stopTimer = null; }
