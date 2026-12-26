// 手记各应用的内容：界面和工具箱共用同一套读取、编辑、删除、记入记忆
import { kvGet, kvSet } from "./kv-db";
import { deleteMemoryEntry, loadMemoryEntries, saveMemoryEntry } from "./memory-storage";
import { loadPages } from "./exchange-diary";
import { loadCapsules, removeCapsule } from "./time-capsule";
import { loadWishes, updateWish } from "./wishlist";
import { cancelCardPush, loadAnniversaries, loadCards, saveAnniversaries } from "./holiday-cards";

export type Kind = "diary" | "capsule" | "wish" | "anniversary" | "card";
/** text 为空字符串表示不可编辑（如未到期的胶囊） */
export type Item = { id: string; text: string; label: string; own: boolean };

const day = (t: number | string) => new Date(t).toLocaleDateString("zh-CN");

export function listItems(kind: Kind, characterId: string): Item[] {
    const mine = <T extends { characterId: string }>(list: T[]) => list.filter(x => x.characterId === characterId);
    if (kind === "diary") return mine(loadPages()).map(p => ({ id: p.id, text: p.text, own: p.author === "char", label: `${day(p.createdAt)} ${p.author === "char" ? "我" : "对方"}写的交换日记` }));
    if (kind === "capsule") return mine(loadCapsules()).map(c => ({ id: c.id, own: false, label: `${day(c.createdAt)} 埋下、${day(c.openAt)} 到期的时间胶囊${c.reply ? "" : "（封存中）"}`, text: c.reply ? `对方当时写的：${c.userLetter}\n我当时写的：${c.charLetter}\n打开后的回应：${c.reply}` : "" }));
    if (kind === "wish") return mine(loadWishes()).filter(w => !w.removed).map(w => ({ id: w.id, own: true, text: w.text, label: w.doneAt ? "已完成的约定" : "还没完成的约定" }));
    if (kind === "anniversary") return mine(loadAnniversaries()).map(a => ({ id: a.id, own: true, text: a.name, label: `纪念日 ${a.date}` }));
    return mine(loadCards()).filter(c => !c.removed).map(c => ({ id: c.id, own: true, text: c.text, label: `${c.date} ${c.title}卡片` }));
}

export function editItem(kind: Kind, id: string, text: string) {
    const patch = <T extends { id: string }>(list: T[], change: Partial<T>) => list.map(x => x.id === id ? { ...x, ...change } : x);
    if (kind === "diary") kvSet("exchange-diary-v1", JSON.stringify(patch(loadPages(), { text })));
    if (kind === "wish") updateWish(id, { text });
    if (kind === "anniversary") saveAnniversaries(patch(loadAnniversaries(), { name: text }));
    if (kind === "card") kvSet("holiday-cards-v1", JSON.stringify(patch(loadCards(), { text })));
}

const memoryId = (key: string) => `keepsake_${key}`;

/** 同一条内容再次记入时覆盖旧记忆，不会重复 */
export async function remember(characterId: string, key: string, content: string) {
    const now = new Date().toISOString();
    await saveMemoryEntry({ id: memoryId(`${characterId}_${key}`), characterId, sourceApp: "diary", type: "long_term", content: `[手记] ${content}`, importance: 0.7, createdAt: now, updatedAt: now });
}
export const forget = (characterId: string, key: string) => deleteMemoryEntry(memoryId(`${characterId}_${key}`));
export const isRemembered = async (characterId: string, key: string) =>
    (await loadMemoryEntries(characterId)).some(m => m.id === memoryId(`${characterId}_${key}`));

export async function rememberItem(kind: Kind, characterId: string, id: string) {
    const item = listItems(kind, characterId).find(i => i.id === id);
    if (!item?.text) throw new Error("这条内容还不能记入记忆");
    await remember(characterId, `${kind}_${id}`, `${item.label}：${item.text}`);
}

/** 修改后同步更新已记入的记忆 */
export async function updateItem(kind: Kind, characterId: string, id: string, text: string) {
    editItem(kind, id, text);
    if (await isRemembered(characterId, `${kind}_${id}`)) await rememberItem(kind, characterId, id);
}

export async function deleteItem(kind: Kind, characterId: string, id: string) {
    if (kind === "diary") kvSet("exchange-diary-v1", JSON.stringify(loadPages().filter(p => p.id !== id)));
    if (kind === "capsule") removeCapsule(id);
    if (kind === "wish") updateWish(id, { removed: true });
    if (kind === "anniversary") {
        for (let i = 0; i <= 30; i++) { const d = new Date(); d.setDate(d.getDate() + i); cancelCardPush(`${d.toLocaleDateString("sv-SE")}:${id}`); }
        saveAnniversaries(loadAnniversaries().filter(a => a.id !== id));
    }
    // 卡片只做标记，避免当天又被重新投递
    if (kind === "card") kvSet("holiday-cards-v1", JSON.stringify(loadCards().map(c => c.id === id ? { ...c, removed: true, opened: true } : c)));
    await forget(characterId, `${kind}_${id}`);
}
