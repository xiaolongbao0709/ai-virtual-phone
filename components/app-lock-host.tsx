"use client";

import { useEffect } from "react";
import { finishLock, getAppLock, getLockRecord, lockPartners, reportScheduled, startPartnerLock } from "@/lib/app-lock";
import { LOCK_REQUEST_EVENT } from "@/lib/lock-directive";
import { isKvHydrated } from "@/lib/kv-db";
import { isChatStorageHydrated, pushChatMessage } from "@/lib/chat-storage";
import { getAgent, runAgentTask } from "@/lib/agent-control";
import { AGENT_REQUEST_EVENT, getAgentChat } from "@/lib/agent-directive";

let working = false;

/** 聊天里发起的代操作：本人点了确认才执行 */
async function runFromChat(sessionId: string, task: string) {
    const agent = getAgent();
    const { pkg } = getAgentChat();
    const character = lockPartners().find(p => p.sessionId === sessionId)?.character;
    if (!agent || !pkg || !character || working) return;
    working = true;
    const say = (content: string) => pushChatMessage({ sessionId, role: "assistant", content: content.replace(/\[代操作[^\]]*\]/g, "") });
    try {
        if (!window.confirm(`${character.name}想帮你操作手机（${pkg}）：\n\n${task}\n\n现在开始吗？`)) return;
        if (!(await agent.status()).enabled) { say("（代操作权限没开，先到应用锁机页面开启）"); return; }
        say(await runAgentTask(character, pkg, task, () => {}));
    } catch (error) {
        say(`（没做成：${error instanceof Error ? error.message : String(error)}）`);
    } finally {
        working = false;
    }
}

/** 锁定结束后让角色回应；处理 TA 在聊天里发起的锁机 */
export function AppLockHost() {
    useEffect(() => {
        const check = async () => {
            const lock = getAppLock();
            if (!lock || document.hidden || !isKvHydrated() || !isChatStorageHydrated()) return;
            const record = getLockRecord();
            if (record && Date.now() >= record.endsAt) await finishLock(true, (await lock.status()).attempts ?? 0);
            else if (!record) await reportScheduled(await lock.status());
        };
        const warn = (e: unknown) => console.warn("[AppLock]", e);
        const run = () => void check().catch(warn);
        const request = (e: Event) => {
            const { sessionId, minutes } = (e as CustomEvent<{ sessionId: string; minutes: number }>).detail;
            void startPartnerLock(sessionId, minutes).catch(warn);
        };
        const agentRequest = (e: Event) => {
            const { sessionId, task } = (e as CustomEvent<{ sessionId: string; task: string }>).detail;
            void runFromChat(sessionId, task).catch(warn);
        };
        window.addEventListener(AGENT_REQUEST_EVENT, agentRequest);
        const timer = window.setInterval(run, 15000);
        document.addEventListener("visibilitychange", run);
        window.addEventListener(LOCK_REQUEST_EVENT, request);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", run);
            window.removeEventListener(LOCK_REQUEST_EVENT, request);
            window.removeEventListener(AGENT_REQUEST_EVENT, agentRequest);
        };
    }, []);
    return null;
}
