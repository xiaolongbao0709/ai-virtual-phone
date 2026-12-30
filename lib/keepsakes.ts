import { kvGet } from "./kv-db";
import { loadChatSessions, loadChatMessages } from "./chat-storage";
import { loadCapsules } from "./time-capsule";
import { loadWishes } from "./wishlist";

const day = (t: number | string) => new Date(t).toLocaleDateString("zh-CN");
const STOP = new Set("这个 那个 就是 什么 怎么 一个 我们 你们 他们 自己 可以 没有 知道 觉得 现在 还是 但是 因为 所以 如果 然后 时候 一下 这样 那样 不是 已经 真的".split(" "));

export function buildReport(characterId: string, year: number) {
  const inYear = (t: number | string) => new Date(t).getFullYear() === year;
  const msgs = loadChatSessions().filter(s => !s.isGroup && s.contactId === characterId)
    .flatMap(s => loadChatMessages(s.id))
    .filter(m => (m.role === "user" || m.role === "assistant") && inYear(m.createdAt));
  const days = new Map<string, number>();
  const words = new Map<string, number>();
  const seg = new Intl.Segmenter("zh-CN", { granularity: "word" });
  for (const m of msgs) {
    days.set(day(m.createdAt), (days.get(day(m.createdAt)) ?? 0) + 1);
    // 去掉 [标签]、<标签> 和链接，避免它们进词频
    const text = m.content.replace(/\[[^\]]*\]|<[^>]*>|https?:\S+|data:\S+/g, " ");
    for (const { segment, isWordLike } of seg.segment(text)) {
      if (isWordLike && segment.length > 1 && !STOP.has(segment)) words.set(segment, (words.get(segment) ?? 0) + 1);
    }
  }
  const songs: { characterId: string; title: string; artist: string; at: number }[] = JSON.parse(kvGet("listen-history-v1") || "[]");
  const plays = new Map<string, number>();
  for (const s of songs) if (s.characterId === characterId && inYear(s.at)) {
    const k = `${s.title} - ${s.artist}`;
    plays.set(k, (plays.get(k) ?? 0) + 1);
  }
  const top = (m: Map<string, number>, n: number) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n);
  const busiest = top(days, 1)[0];
  const first = msgs.map(m => +new Date(m.createdAt)).sort((a, b) => a - b)[0];
  const moments = [
    ...(first ? [`${day(first)} 今年的第一次聊天`] : []),
    ...(busiest ? [`${busiest[0]} 聊得最多的一天（${busiest[1]} 条）`] : []),
    ...loadWishes().filter(w => w.characterId === characterId && !w.removed && w.doneAt && inYear(w.doneAt))
      .map(w => `${day(w.doneAt!)} 完成约定：${w.text}`),
    ...loadCapsules().filter(c => c.characterId === characterId && inYear(c.createdAt))
      .map(c => `${day(c.createdAt)} 埋下时间胶囊`),
  ];
  const months = Array.from({ length: 12 }, (_, i) => msgs.filter(m => new Date(m.createdAt).getMonth() === i).length);
  return { months, days: days.size, total: msgs.length, words: top(words, 8), songs: top(plays, 5), moments: moments.slice(0, 10) };
}
