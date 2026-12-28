// 桌宠绑定的角色，以及放到手机桌面时用的台词
import { lockPartners, partnerLook } from "./app-lock";
import { askCharacter, recentChat } from "./character-voice";
import { getDevice } from "./device";
import { kvGet, kvSet } from "./kv-db";
import { setMascotIdentity } from "./mascot-settings";
import type { PetSay } from "./pet-game";

const KEY = "pet-bind-v1";
export const boundSession = () => kvGet(KEY) || "";
export const boundPartner = () => lockPartners().find(p => p.sessionId === boundSession());

// 角色自己写的台词：养成回应、开场白、桌面上冒出来的话。按角色存，改了人设就重写
export type PetLines = Record<PetSay | "greet", string> & { idle: string[]; source: string };
const LINES_KEY = "pet-lines-v1";
const SITUATIONS: [PetSay | "greet", string][] = [
    ["greet", "对方打开和你的对话"], ["feed", "对方喂你吃东西"], ["full", "你已经很饱，对方还要喂"],
    ["pat", "对方摸摸你"], ["patMany", "对方摸了太多次"], ["tired", "你饿得没力气玩游戏"],
    ["draw", "猜拳平手"], ["lose", "猜拳你输了"], ["win", "猜拳你赢了"],
];
type Partner = NonNullable<ReturnType<typeof boundPartner>>;
const sourceOf = ({ character }: Partner) => `${character.id}\n${character.name}\n${character.persona}\n${character.personality}`;

export function petLines(): PetLines | null {
    const partner = boundPartner();
    if (!partner) return null;
    try {
        const saved: PetLines | null = JSON.parse(kvGet(LINES_KEY) || "null");
        return saved?.source === sourceOf(partner) ? saved : null;
    } catch { return null; }
}

export async function writePetLines(): Promise<PetLines> {
    const partner = boundPartner();
    if (!partner) throw new Error("请先选一个角色");
    const text = await askCharacter(partner.character,
        `你变成了陪在对方手机里的桌宠。用你本人的性格和口吻写台词，符合你们的关系。只输出一个 JSON 对象，不要别的文字。字段：${SITUATIONS.map(([key, when]) => `"${key}"（${when}时说的一句话）`).join("、")}、"idle"（数组，12 句你在对方手机桌面上偶尔冒出来的话，不提具体时间点）。每句 30 字以内，不要动作描写。`,
        `最近的聊天：\n${recentChat(partner.character.id)}`);
    const data = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
    const line = (value: unknown) => typeof value === "string" ? value.trim() : "";
    const idle = (Array.isArray(data.idle) ? data.idle : []).map(line).filter(Boolean).slice(0, 12);
    if (!idle.length || SITUATIONS.some(([key]) => !line(data[key]))) throw new Error("台词不完整，请再试一次");
    const lines = { ...Object.fromEntries(SITUATIONS.map(([key]) => [key, line(data[key])])), idle, source: sourceOf(partner) } as PetLines;
    // 写的过程中可能已经换了角色
    if (boundSession() !== partner.sessionId) throw new Error("角色已经换了");
    kvSet(LINES_KEY, JSON.stringify(lines));
    syncIdentity();
    return lines;
}

/** 把绑定角色的最新名字、头像和人设交给桌宠 */
export function syncIdentity() {
    const character = boundPartner()?.character;
    setMascotIdentity(character ? {
        name: character.name,
        avatar: character.avatar || "",
        persona: [character.persona, character.personality].filter(Boolean).join("\n"),
        greeting: petLines()?.greet,
    } : null);
}
export function bindSession(sessionId: string) {
    kvSet(KEY, sessionId);
    syncIdentity();
}

/** 网页在后台时没法现场生成，放出去之前让角色先写好一批 */
export async function putPetOnDesktop(): Promise<string | undefined> {
    const device = getDevice();
    const partner = boundPartner();
    if (!device || !partner) throw new Error("请先选一个角色");
    let lines = petLines()?.idle;
    let warning: string | undefined;
    try { lines = (await writePetLines()).idle; }
    catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        // 没有角色台词就不放出去，不用通用台词顶替
        if (!lines) throw new Error(`台词没写成：${reason}`);
        warning = `新台词没写成，先用上次的：${reason}`;
    }
    const look = await partnerLook(partner.sessionId);
    await device.startPet({ name: look.name, avatar: look.avatar, lines });
    return warning;
}
