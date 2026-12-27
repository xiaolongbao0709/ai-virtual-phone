// 实时打字里 TA 的草稿：~~删掉的话~~。聊天记录只存成稿，草稿另存
import { kvGet, kvSet } from "./kv-db";

const DRAFT = /~~([\s\S]+?)~~/g;
const KEY = "live-drafts-v1";
let capture: { sessionId: string; raw: string[] } | null = null;

export const cleanDraft = (content: string) => content.replace(DRAFT, "").trim();
export const loadDrafts = (): Record<string, string[]> => JSON.parse(kvGet(KEY) || "{}");

export function saveDrafts(messageId: string, raw: string) {
    const drafts = [...raw.matchAll(DRAFT)].map(m => m[1]);
    if (!drafts.length) return;
    const all = Object.entries(loadDrafts()).slice(-199);
    kvSet(KEY, JSON.stringify(Object.fromEntries([...all, [messageId, drafts]])));
}

export const startCapture = (sessionId: string) => { capture = { sessionId, raw: [] }; };
export function endCapture(): string[] {
    const raw = capture?.raw ?? [];
    capture = null;
    return raw;
}

/** 消息入库前调用 */
export function takeDrafts(content: string, sessionId: string, messageId: string): string {
    if (capture?.sessionId !== sessionId) return content;
    capture.raw.push(content);
    saveDrafts(messageId, content);
    return cleanDraft(content) || "……";
}
