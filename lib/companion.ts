// 拍照任务与专注陪伴的数据和角色回应
import { kvGet, kvSet } from "./kv-db";
import { loadCharacters } from "./character-storage";
import { loadChatMessages, loadChatSessions } from "./chat-storage";
import { askCharacter, recentChat } from "./character-voice";
import { generateBackgroundCompletionRounds, saveBackgroundCompletionRounds } from "./follow-up-service";

/** 走完整聊天流程让角色在私聊里回应，返回这次新发的文字 */
export async function replyInChat(sessionId: string, note: string): Promise<string> {
    const session = loadChatSessions().find(s => s.id === sessionId);
    if (!session) throw new Error("找不到这个私聊");
    const history = loadChatMessages(sessionId);
    const known = new Set(history.map(m => m.id));
    const rounds = await generateBackgroundCompletionRounds(session, history, { appTags: ["chat", "text"], retryNote: note });
    const saved = await saveBackgroundCompletionRounds(rounds, sessionId, 0, undefined, history);
    if (!saved.hasVisible) throw new Error("TA 这次没有回复");
    return loadChatMessages(sessionId).filter(m => !known.has(m.id) && m.role === "assistant").map(m => m.content).filter(Boolean).join("\n");
}

export const today = () => new Date().toLocaleDateString("sv-SE");

export type PhotoTask = { date: string; topic: string; imageRef?: string; videoRef?: string; comment?: string };
export const loadPhotoTasks = (sessionId: string): PhotoTask[] => JSON.parse(kvGet("photo-tasks-v1") || "{}")[sessionId] ?? [];

export function savePhotoTask(sessionId: string, task: PhotoTask) {
    const all = JSON.parse(kvGet("photo-tasks-v1") || "{}");
    all[sessionId] = [task, ...loadPhotoTasks(sessionId).filter(t => t.date !== task.date)].slice(0, 365);
    kvSet("photo-tasks-v1", JSON.stringify(all));
}

export async function newPhotoTopic(sessionId: string): Promise<string> {
    const contactId = loadChatSessions().find(s => s.id === sessionId)?.contactId;
    const character = loadCharacters().find(c => c.id === contactId);
    if (!character || !contactId) throw new Error("找不到这个角色");
    const used = loadPhotoTasks(sessionId).slice(0, 20).map(t => t.topic).join("、");
    const topic = await askCharacter(character,
        "你给对方出一个今天的拍照题目，要在日常生活里容易拍到，符合你的性格。只输出题目本身，一句话，30 字以内。",
        `最近的聊天：\n${recentChat(contactId)}\n出过的题目（不要重复）：${used || "无"}`);
    savePhotoTask(sessionId, { date: today(), topic });
    return topic;
}

// ── 专注陪伴 ──
export type Focus = { sessionId: string; task: string; minutes: number; startedAt: number; leaves: number; awayMs: number; hiddenAt?: number };
const KEY = "focus-session-v1";
const listeners = new Set<() => void>();
let cache: Focus | null | undefined;

export function getFocus(): Focus | null {
    if (cache === undefined) {
        try { cache = JSON.parse(localStorage.getItem(KEY) || "null"); } catch { cache = null; }
    }
    return cache ?? null;
}
export const subscribeFocus = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export function setFocus(next: Focus | null) {
    cache = next;
    if (next) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
    listeners.forEach(fn => fn());
}

export function finishFocus(focus: Focus, completed: boolean): Promise<string> {
    const minutes = Math.round(Math.min(Date.now() - focus.startedAt, focus.minutes * 60_000) / 60_000);
    setFocus(null);
    return replyInChat(focus.sessionId,
        `（系统提示：你刚才陪对方专注做「${focus.task || "自己的事"}」。计划 ${focus.minutes} 分钟，${completed ? "对方完成了" : `进行到 ${minutes} 分钟时对方提前结束了`}。`
        + `期间对方切出应用 ${focus.leaves} 次，共约 ${Math.round(focus.awayMs / 60_000)} 分钟。按你的性格在私聊里说几句：可以夸、可以念叨，只说上面给出的事实。）`);
}
