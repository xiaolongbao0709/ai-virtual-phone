// 信箱：每个角色单独一套往来信件
import { kvGet, kvSet } from "./kv-db";
import { ask } from "./time-capsule";
import { forget, isRemembered, remember } from "./keepsake-items";

export type Letter = {
  id: string; characterId: string; from: "user" | "char"; title: string; text: string; createdAt: number;
  images?: string[]; replyTo?: string; star?: boolean; box?: string; archived?: boolean; unread?: boolean; error?: string;
};

const KEY = "letters-v1";
export function loadLetters(): Letter[] {
  try { return JSON.parse(kvGet(KEY) || "[]"); } catch { return []; }
}
const save = (list: Letter[]) => kvSet(KEY, JSON.stringify(list));
export const patchLetter = (id: string, patch: Partial<Letter>) => save(loadLetters().map(l => l.id === id ? { ...l, ...patch } : l));

const content = (l: Letter) => `${new Date(l.createdAt).toLocaleDateString("zh-CN")} ${l.from === "user" ? "对方" : "我"}写的信${l.title && `《${l.title}》`}：${l.text}`;
const memoryKey = (id: string) => `letter_${id}`;
export const isLetterRemembered = (l: Letter) => isRemembered(l.characterId, memoryKey(l.id));
export const rememberLetter = (l: Letter) => remember(l.characterId, memoryKey(l.id), content(l));
export const forgetLetter = (l: Letter) => forget(l.characterId, memoryKey(l.id));

export async function editLetter(l: Letter, title: string, text: string, images?: string[]) {
  patchLetter(l.id, { title, text, images });
  if (await isLetterRemembered(l)) await rememberLetter({ ...l, title, text });
}

export async function deleteLetter(l: Letter) {
  save(loadLetters().filter(x => x.id !== l.id));
  await forgetLetter(l);
}

const running = new Set<string>();
export const isAnswering = (id: string) => running.has(id);

export async function answerLetter(id: string) {
  const letter = loadLetters().find(l => l.id === id);
  if (!letter || running.has(id)) return;
  running.add(id);
  patchLetter(id, { error: undefined });
  try {
    const history = loadLetters().filter(l => l.characterId === letter.characterId && l.id !== id && l.createdAt < letter.createdAt)
      .slice(-4).map(l => `${l.from === "user" ? "我" : "你"}的信：${l.text}`).join("\n\n");
    const text = await ask(letter.characterId,
      `我们在通信。之前的几封：\n${history || "（还没有）"}\n\n我刚寄给你的信${letter.title && `《${letter.title}》`}：\n${letter.text}\n\n${letter.images?.length ? `（信里夹了 ${letter.images.length} 张照片。你看不到画面内容，可以提到收到了照片，但不要编造画面。）\n` : ""}请以你的身份回一封信。只输出信的正文。`);
    if (!loadLetters().some(l => l.id === id)) return; // 生成期间被删掉了
    save([...loadLetters(), { id: crypto.randomUUID(), characterId: letter.characterId, from: "char", box: loadLetters().find(l => l.id === id)?.box, title: letter.title && `回：${letter.title.replace(/^回：/, "")}`, text, createdAt: Date.now(), replyTo: id, unread: true }]);
  } catch (e) {
    patchLetter(id, { error: e instanceof Error ? e.message : "回信失败" });
  } finally { running.delete(id); }
}

export function sendLetter(characterId: string, title: string, text: string, images: string[] = []) {
  const id = crypto.randomUUID();
  save([...loadLetters(), { id, characterId, from: "user", title, text, images, createdAt: Date.now() }]);
  void answerLetter(id);
}
