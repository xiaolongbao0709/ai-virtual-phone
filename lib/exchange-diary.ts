import { kvGet, kvSet, isKvHydrated } from "./kv-db";
import { sendBrowserNotification } from "./browser-notification";
import { ask } from "./time-capsule";

export type Page = {
  id: string; characterId: string; author: "user" | "char"; text: string; createdAt: number;
  notes?: Record<number, string>; // 段落序号 -> 批注
  replyDueAt?: number; replied?: boolean; error?: string; mood?: string;
};

const KEY = "exchange-diary-v1";
export function loadPages(): Page[] {
  try { return JSON.parse(kvGet(KEY) || "[]"); } catch { return []; }
}
function save(list: Page[]) { kvSet(KEY, JSON.stringify(list)); }
export const paragraphs = (text: string) => text.split(/\n+/).filter(p => p.trim());

export function writePage(characterId: string, text: string, mood?: string) {
  const delay = (10 + Math.random() * 50) * 60_000; // 10~60 分钟后回
  save([...loadPages(), { id: crypto.randomUUID(), characterId, author: "user", text, mood, createdAt: Date.now(), replyDueAt: Date.now() + delay }]);
}

const running = new Set<string>();
export const isReplying = (id: string) => running.has(id);
export async function replyTo(id: string) {
  const page = loadPages().find(p => p.id === id);
  if (!page || page.replied || running.has(id)) return;
  running.add(id);
  try {
    const numbered = paragraphs(page.text).map((p, i) => `[${i}] ${p}`).join("\n");
    const history = loadPages().filter(p => p.characterId === page.characterId && p.id !== id).slice(-4)
      .map(p => `${p.author === "user" ? "我" : "你"}：${p.text}`).join("\n\n");
    const raw = await ask(page.characterId,
      `这是我们轮流写的交换日记。之前几篇：\n${history || "（还没有）"}\n\n我新写的（${page.mood ? `天气和心情：${page.mood}；` : ""}按段编号）：\n${numbered}\n\n请回一篇你的日记，并挑 1~3 段写简短批注。只输出 JSON：{"entry":"正文","notes":[{"p":段落编号,"text":"批注"}]}`);
    let entry = raw;
    const notes: Record<number, string> = {};
    try {
      const data = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
      if (typeof data.entry === "string") entry = data.entry;
      for (const n of data.notes ?? []) notes[n.p] = String(n.text);
    } catch { /* 模型没按 JSON 输出时，整段当正文 */ }
    if (!loadPages().some(p => p.id === id)) return; // 生成期间被删掉了
    save([
      ...loadPages().map(p => p.id === id ? { ...p, notes, replied: true, error: undefined } : p),
      { id: crypto.randomUUID(), characterId: page.characterId, author: "char", text: entry, createdAt: Date.now() },
    ]);
    sendBrowserNotification("交换日记有回信了");
  } catch (e) {
    // 记下错误，避免定时器反复调用 API
    save(loadPages().map(p => p.id === id ? { ...p, error: e instanceof Error ? e.message : "回复失败" } : p));
  } finally { running.delete(id); }
}

export function replyDue() {
  if (!isKvHydrated()) return;
  for (const p of loadPages()) {
    if (p.author === "user" && !p.replied && !p.error && (p.replyDueAt ?? 0) <= Date.now()) void replyTo(p.id);
  }
}
if (typeof window !== "undefined") window.setInterval(replyDue, 60_000);
