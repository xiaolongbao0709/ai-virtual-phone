// 聊天设置里的「关系与称呼」：按角色保存，角色可按开关自行修改自己那部分
import { kvGet, kvSet } from "./kv-db";

export type Relation = {
    charView: string;      // 角色认为的关系
    userView: string;      // 我认为的关系
    charCallsMe: string;   // 角色平常怎么称呼我
    iCallChar: string;     // 我平常怎么称呼角色
    allowCharEdit: boolean; // 允许角色修改 charView 和 charCallsMe
};

export const RELATION_EVENT = "chat-relation-updated";
const KEY = "chat_relations_v1";
const EMPTY: Relation = { charView: "", userView: "", charCallsMe: "", iCallChar: "", allowCharEdit: false };

const readAll = (): Record<string, Partial<Relation>> => {
    try { return JSON.parse(kvGet(KEY) || "{}"); } catch { return {}; }
};

export function getRelation(characterId: string): Relation {
    return { ...EMPTY, ...readAll()[characterId] };
}

export function setRelation(characterId: string, patch: Partial<Relation>): Relation {
    const all = readAll();
    const next = { ...EMPTY, ...all[characterId], ...patch };
    all[characterId] = next;
    kvSet(KEY, JSON.stringify(all));
    if (typeof window !== "undefined") window.dispatchEvent(new Event(RELATION_EVENT));
    return next;
}

/** 写给模型看的关系说明；canEdit 为当前场景能否使用修改指令 */
export function relationPrompt(characterId: string, userName: string, canEdit = false): string {
    const r = getRelation(characterId);
    const lines = [
        r.charView && `你认为你和${userName}的关系是：${r.charView}`,
        r.userView && `${userName}认为你们的关系是：${r.userView}`,
        r.charCallsMe && `你平常称呼${userName}为：${r.charCallsMe}`,
        r.iCallChar && `${userName}平常称呼你为：${r.iCallChar}`,
    ].filter(Boolean) as string[];
    if (canEdit && r.allowCharEdit) lines.push(
        `当你对这段关系的看法，或对${userName}的称呼确实发生了变化时，可以单独一行输出 [修改关系:新的关系] 或 [修改称呼:新的称呼]（各不超过20字）。只在剧情真的发展到那一步时使用，不要频繁修改，也不要解释这个指令。`,
    );
    return lines.length ? `【关系与称呼】\n${lines.join("\n")}` : "";
}

/** 从回复里剥离修改指令 */
export function extractRelationDirectives(content: string) {
    let charView: string | undefined;
    let charCallsMe: string | undefined;
    const rest = content
        .replace(/\[修改关系[:：]\s*([^\]\n]{1,40})\]/g, (_, v: string) => { charView = v.trim(); return ""; })
        .replace(/\[修改称呼[:：]\s*([^\]\n]{1,40})\]/g, (_, v: string) => { charCallsMe = v.trim(); return ""; });
    return { content: rest === content ? content : rest.trim(), charView, charCallsMe };
}

/** 按开关应用角色的修改，返回给聊天室显示的提示 */
export function applyRelationChange(characterId: string, charName: string, change: { charView?: string; charCallsMe?: string }): string[] {
    const current = getRelation(characterId);
    if (!current.allowCharEdit) return [];
    const patch: Partial<Relation> = {};
    const notices: string[] = [];
    if (change.charView && change.charView !== current.charView) {
        patch.charView = change.charView;
        notices.push(`${charName}把认为的关系改成了「${change.charView}」`);
    }
    if (change.charCallsMe && change.charCallsMe !== current.charCallsMe) {
        patch.charCallsMe = change.charCallsMe;
        notices.push(`${charName}现在称呼你为「${change.charCallsMe}」`);
    }
    if (notices.length) setRelation(characterId, patch);
    return notices;
}
