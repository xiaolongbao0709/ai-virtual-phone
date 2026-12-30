// 在私聊里让角色代操作。单独成文件，避免和 chat-storage 循环引用
import { kvGet, kvSet } from "./kv-db";

export const AGENT_REQUEST_EVENT = "agent-task-request";
const KEY = "agent-chat-v1";
export const getAgentChat = (): { sessionId: string; pkg: string } => {
    try { return JSON.parse(kvGet(KEY) || '{"sessionId":"","pkg":""}'); } catch { return { sessionId: "", pkg: "" }; }
};
export const setAgentChat = (sessionId: string, pkg: string) => kvSet(KEY, JSON.stringify({ sessionId, pkg }));

const allowed = (sessionId?: string) => typeof window !== "undefined" && !!sessionId && getAgentChat().sessionId === sessionId
    && (window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.() === true;

export const agentPrompt = (sessionId?: string) => allowed(sessionId)
    ? "【代操作】只有当对方明确让你帮忙操作手机（例如帮忙回消息）时，单独一行写：[代操作:具体任务]，任务里写清找谁、做什么。同时用正常的话回应，不要假装已经做完。"
    : "";

export function takeAgentDirective(content: string, sessionId: string, createdAt: string): string {
    if (!allowed(sessionId)) return content;
    let task = "";
    const rest = content.replace(/\[代操作[:：]\s*([^\]\n]{1,200})\]/g, (_, v: string) => { task = v.trim(); return ""; });
    if (rest === content) return content;
    // 补进来的旧消息不触发
    if (task && Date.now() - new Date(createdAt).getTime() < 5 * 60_000) {
        setTimeout(() => window.dispatchEvent(new CustomEvent(AGENT_REQUEST_EVENT, { detail: { sessionId, task } })), 0);
    }
    return rest.trim() || "（想帮你操作手机）";
}
