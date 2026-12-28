// 桌宠绑定的角色，以及放到手机桌面时用的台词
import { lockPartners, partnerLook } from "./app-lock";
import { askCharacter, recentChat } from "./character-voice";
import { getDevice } from "./device";
import { kvGet, kvSet } from "./kv-db";
import { setMascotIdentity } from "./mascot-settings";

const KEY = "pet-bind-v1";
export const boundSession = () => kvGet(KEY) || "";
export const boundPartner = () => lockPartners().find(p => p.sessionId === boundSession());

/** 把绑定角色的最新名字、头像和人设交给桌宠 */
export function syncIdentity() {
    const character = boundPartner()?.character;
    setMascotIdentity(character ? {
        name: character.name,
        avatar: character.avatar || "",
        persona: [character.persona, character.personality].filter(Boolean).join("\n"),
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
    let lines = ["我在这儿呢。", "别看手机太久啦。", "想我了没？"];
    let warning: string | undefined;
    try {
        const text = await askCharacter(partner.character,
            "你变成了待在对方手机桌面上的小挂件。写 12 句你偶尔会冒出来说的话，符合你的性格和你们的关系。一行一句，每句 30 字以内，不要编号、引号和动作描写，不要提具体的时间点。",
            `最近的聊天：\n${recentChat(partner.character.id)}`);
        const written = text.split("\n").map(l => l.trim()).filter(Boolean).slice(0, 12);
        if (written.length) lines = written;
    } catch (e) { warning = `台词没写成，先用默认的：${e instanceof Error ? e.message : String(e)}`; }
    const look = await partnerLook(partner.sessionId);
    await device.startPet({ name: look.name, avatar: look.avatar, lines });
    return warning;
}
