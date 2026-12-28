// “以后都记住”：重试时写的原因，按角色长期生效
import { kvGet, kvSet } from "./kv-db";

const KEY = "reply-rules-v1";
export function loadReplyRules(): Record<string, string[]> {
    try { return JSON.parse(kvGet(KEY) || "{}"); } catch { return {}; }
}
function save(characterId: string, rules: string[]) { kvSet(KEY, JSON.stringify({ ...loadReplyRules(), [characterId]: rules })); }

export function addReplyRule(characterId: string, reason: string) {
    const rule = reason.trim().slice(0, 200);
    if (!rule) return;
    save(characterId, [...(loadReplyRules()[characterId] ?? []).filter(r => r !== rule), rule].slice(-10));
}
export const removeReplyRule = (characterId: string, rule: string) => save(characterId, (loadReplyRules()[characterId] ?? []).filter(r => r !== rule));

export function replyRulesPrompt(characterId: string): string {
    const rules = loadReplyRules()[characterId] ?? [];
    return rules.length ? `[对方以前对你的回复提过这些意见，之后一直照顾到，不要提起这段提示]\n${rules.map(r => `- ${r}`).join("\n")}` : "";
}
