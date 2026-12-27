import { kvGet, kvSet, isKvHydrated } from "./kv-db";
import { loadCharacters } from "./character-storage";
import { sendLLMRequest } from "./chat-engine";
import { assemblePromptPayload } from "./llm-prompt-assembler";
import { loadApiConfigs, loadBindingConfig, loadPresets, loadWorldBooks, loadRegexes, resolveBinding, resolveUserIdentity } from "./settings-storage";
import { loadMemoryConfig } from "./memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { prepareShortTermContext } from "./short-term-assembler";
import { sendBrowserNotification } from "./browser-notification";

export type Capsule = {
  id: string; characterId: string; createdAt: number; openAt: number;
  userLetter: string; charLetter: string;
  reply?: string; notified?: boolean; wax?: string;
};

const KEY = "time-capsules-v1";
export function loadCapsules(): Capsule[] {
  try { return JSON.parse(kvGet(KEY) || "[]"); } catch { return []; }
}
function save(list: Capsule[]) { kvSet(KEY, JSON.stringify(list)); }
/** 批量并入已有内容（按 id 去重），给情侣空间迁移旧胶囊用 */
export function addCapsules(items: Capsule[]) {
  const list = loadCapsules();
  save([...list, ...items.filter(i => !list.some(c => c.id === i.id))]);
}
export function removeCapsule(id: string) { save(loadCapsules().filter(c => c.id !== id)); }

export async function ask(characterId: string, instruction: string): Promise<string> {
  const character = loadCharacters().find(c => c.id === characterId);
  if (!character) throw new Error("找不到角色");
  const slot = resolveBinding(loadBindingConfig(), characterId, "diary");
  const api = loadApiConfigs().find(a => a.id === slot.apiConfigId);
  if (!api) throw new Error("请先给「日记」绑定 API 配置");
  const presets = loadPresets();
  const preset = presets.find(p => p.id === slot.presetId) ?? presets.find(p => p.builtIn) ?? null;
  const worldBooks = loadWorldBooks().filter(w => slot.worldBookIds?.includes(w.id));
  const regexes = loadRegexes().filter(r => slot.regexIds?.includes(r.id));
  const userIdentity = resolveUserIdentity(characterId, "diary");
  const config = loadMemoryConfig();
  const ctx = prepareShortTermContext(characterId, "diary", { history: [] });
  const [memories, core] = await Promise.all([
    retrieveMemoriesForPrompt(characterId, ctx.wbActivationContext, config).catch(() => []),
    retrieveCoreMemoriesForPrompt(characterId, config).catch(() => []),
  ]);
  const messages = assemblePromptPayload({
    character, history: [], preset, worldBooks, regexes, userIdentity,
    appId: "diary", appTags: ["diary"],
    longTermMemories: formatLongTermMemories(memories),
    coreMemories: formatCoreMemories(core),
    worldBookActivationContext: ctx.wbActivationContext,
    recentBlocks: ctx.recentBlocks, unifiedRecentItems: ctx.unifiedRecentItems,
  });
  messages.push({ role: "user", content: instruction });
  const text = (await sendLLMRequest(api, preset, messages, regexes,
    { characterName: `手记:${character.name}`, userName: userIdentity?.name ?? "用户" },
    { appId: "diary", appTags: ["diary"] })).trim();
  if (!text) throw new Error("角色没有写出内容，请重试");
  return text;
}

const day = (t: number) => new Date(t).toLocaleDateString("zh-CN");

export async function createCapsule(characterId: string, userLetter: string, openAt: number, wax?: string) {
  // 角色写信时看不到用户的信
  const charLetter = await ask(characterId,
    `我们在埋时间胶囊，${day(openAt)} 才能打开。请以你的身份给那时的我写一封信。只输出信的正文。`);
  save([...loadCapsules(), { id: crypto.randomUUID(), characterId, createdAt: Date.now(), openAt, userLetter, charLetter, wax }]);
}

export async function openCapsule(id: string) {
  const c = loadCapsules().find(x => x.id === id);
  if (!c || c.reply || Date.now() < c.openAt) return;
  const reply = await ask(c.characterId,
    `${day(c.createdAt)} 埋下的时间胶囊今天打开了。\n我当时写的：\n${c.userLetter}\n\n你当时写的：\n${c.charLetter}\n\n结合这段时间我们的聊天记忆回应当初的话，不要编造没发生过的事。只输出正文。`);
  save(loadCapsules().map(x => x.id === id ? { ...x, reply } : x));
}

function notifyDue() {
  if (!isKvHydrated() || !document.hidden) return;
  const list = loadCapsules();
  const due = list.filter(c => !c.notified && !c.reply && c.openAt <= Date.now());
  if (!due.length) return;
  sendBrowserNotification("时间胶囊到期了", { body: `有 ${due.length} 个胶囊可以打开` });
  save(list.map(c => due.some(d => d.id === c.id) ? { ...c, notified: true } : c));
}
if (typeof window !== "undefined") window.setInterval(notifyDue, 60_000);
