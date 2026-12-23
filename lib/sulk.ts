import { kvGet, kvSet } from "./kv-db";

type Mood = { anger: number; lastId?: string };
type State = { enabled: boolean; moods: Record<string, Mood> };
const KEY = "sulk-state-v1";

const HURT = /(讨厌你|不理你|别烦我|你好烦|烦死你|滚开|闭嘴|不想理你|分手)/;
const SORRY = /(对不起|抱歉|我错了|原谅我|别生气)/;
const GIFT = /(送你|给你买|给你带了|礼物给你)/;

export function loadSulk(): State {
  try { return { enabled: false, moods: {}, ...JSON.parse(kvGet(KEY) || "{}") }; }
  catch { return { enabled: false, moods: {} }; }
}
function save(state: State) { kvSet(KEY, JSON.stringify(state)); }
export function setSulkEnabled(enabled: boolean) { save({ enabled, moods: {} }); }

/** 按最新一条用户消息更新情绪，并给提示词追加语气要求 */
export function applySulk(
  characterId: string,
  history: { id: string; role: string; content: string }[],
  messages: { role: string; content: unknown }[],
) {
  const state = loadSulk();
  if (!state.enabled) return;
  const mood = state.moods[characterId] ?? { anger: 0 };
  const last = [...history].reverse().find(m => m.role === "user");
  if (last && last.id !== mood.lastId) {
    mood.lastId = last.id;
    if (HURT.test(last.content)) mood.anger = 100;
    else if (GIFT.test(last.content)) mood.anger = Math.max(0, mood.anger - 60);
    else if (SORRY.test(last.content)) mood.anger = Math.max(0, mood.anger - 50);
    state.moods[characterId] = mood;
    save(state);
  }
  if (mood.anger <= 0) return;
  messages.push({
    role: "system",
    content: mood.anger > 50
      ? "你正在和对方闹别扭，还在生气：回复要很短、冷淡，只回一两句，但不辱骂、不威胁、不用愧疚感挟持对方。若对方在求助或情绪很差，立即放下别扭认真回应。"
      : "你的气消了一些但还有点别扭：回复偏短，语气稍缓。若对方在求助或情绪很差，认真回应。",
  });
}

export async function sulkDelay(characterId: string, signal?: AbortSignal) {
  const state = loadSulk();
  const anger = state.enabled ? state.moods[characterId]?.anger ?? 0 : 0;
  if (anger <= 0 || signal?.aborted) return;
  await new Promise<void>(resolve => {
    const done = () => { clearTimeout(timer); signal?.removeEventListener("abort", done); resolve(); };
    const timer = setTimeout(done, anger * 300); // 最长 30 秒
    signal?.addEventListener("abort", done);
  });
  signal?.throwIfAborted();
}
