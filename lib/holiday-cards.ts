import { kvGet, kvSet, isKvHydrated } from "./kv-db";
import { loadChatSessions, loadChatMessages, pushChatMessage, updateChatMessage } from "./chat-storage";
import { getLunarInfo } from "./lunar";
import { sendBrowserNotification } from "./browser-notification";
import { ask } from "./time-capsule";
import { armTimedWakeBailout, cancelBailoutKey } from "./push-bailout-client";

export type Card = { id: string; characterId: string; title: string; icon: string; date: string; text: string; opened?: boolean; badge?: string; removed?: boolean };
export type Anniversary = { id: string; characterId: string; name: string; date: string; repeat?: "year" | "month" | "once" | "days" }; // date: YYYY-MM-DD

const SOLAR: Record<string, [string, string]> = {
  "1-1": ["元旦", "🎆"], "2-14": ["情人节", "🌹"], "3-14": ["白色情人节", "🤍"], "5-20": ["520", "💗"],
  "6-1": ["儿童节", "🎈"], "10-31": ["万圣节", "🎃"], "12-24": ["平安夜", "🍎"], "12-25": ["圣诞节", "🎄"], "12-31": ["跨年夜", "🥂"],
};
const LUNAR: Record<string, [string, string]> = {
  "正月初一": ["春节", "🧧"], "正月十五": ["元宵节", "🏮"], "五月初五": ["端午节", "🐉"],
  "七月初七": ["七夕", "🎋"], "八月十五": ["中秋节", "🥮"],
};

function read<T>(key: string): T[] {
  try { return JSON.parse(kvGet(key) || "[]"); } catch { return []; }
}
export const loadCards = () => read<Card>("holiday-cards-v1");
const saveCards = (list: Card[]) => kvSet("holiday-cards-v1", JSON.stringify(list));
export const openCard = (id: string) => saveCards(loadCards().map(c => c.id === id ? { ...c, opened: true } : c));
export const loadAnniversaries = () => read<Anniversary>("anniversaries-v1");
export const saveAnniversaries = (list: Anniversary[]) => kvSet("anniversaries-v1", JSON.stringify(list));

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function holidaysOn(now: Date): [string, string][] {
  const list: [string, string][] = [];
  const solar = SOLAR[`${now.getMonth() + 1}-${now.getDate()}`];
  if (solar) list.push(solar);
  const l = getLunarInfo(now);
  const lunar = l && LUNAR[`${l.monthLabel}${l.dayLabel}`];
  if (lunar) list.push(lunar);
  const next = getLunarInfo(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  if (next && `${next.monthLabel}${next.dayLabel}` === "正月初一") list.push(["除夕", "🧨"]);
  return list;
}

type Due = Omit<Card, "text" | "date">;

/** 从 start 到 day 是什么纪念日；不是则返回空串 */
function milestone(start: string, day: Date, repeat: Anniversary["repeat"] = "year"): string {
  const today = iso(day);
  if (today < start) return "";
  const [y, m, d] = start.split("-").map(Number);
  const n = Math.round((Date.parse(today) - Date.parse(start)) / 86400000) + 1;
  // 29/30/31 号遇到短月时，落在当月最后一天
  const sameDay = day.getDate() === Math.min(d, new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate());
  const years = day.getFullYear() - y;
  const months = years * 12 + day.getMonth() + 1 - m;
  if (repeat === "once") return today === start ? "就是今天" : "";
  if (repeat === "days") return n % 100 === 0 || n === 520 ? `第 ${n} 天` : "";
  if (repeat === "month") return sameDay && months > 0 ? (months % 12 ? `${months} 个月` : `${months / 12} 周年`) : "";
  if (!sameDay || day.getMonth() + 1 !== m) return "";
  return years > 0 ? `${years} 周年` : "就是今天";
}

const directSessions = () => loadChatSessions().filter(s => !s.isGroup)
  .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));

function dueOn(day: Date): Due[] {
  const date = iso(day);
  const sessions = directSessions();
  const due: Due[] = [];
  const latest = sessions.find(s => loadChatMessages(s.id, 1).length);
  if (latest) for (const [title, icon] of holidaysOn(day)) {
    due.push({ id: `${date}:${title}`, characterId: latest.contactId, title, icon });
  }
  for (const s of sessions) {
    const first = loadChatMessages(s.id)[0];
    if (!first) continue;
    const start = iso(new Date(first.createdAt));
    if (start === date) continue;
    const yearly = milestone(start, day);
    const days = milestone(start, day, "days");
    const badge = yearly || days;
    if (badge) due.push({ id: `${date}:${s.contactId}:met`, characterId: s.contactId, title: `认识${badge}`, icon: "💞", badge });
  }
  for (const a of loadAnniversaries()) {
    const badge = milestone(a.date, day, a.repeat);
    if (badge) due.push({ id: `${date}:${a.id}`, characterId: a.characterId, title: a.name, icon: "🎀", badge });
  }
  return due;
}

/** 这个纪念日还有几天到；400 天内没有则返回 null */
export function daysUntil(a: Anniversary): number | null {
  for (let i = 0; i <= 400; i++) if (milestone(a.date, dayOffset(i), a.repeat)) return i;
  return null;
}

export const isChristmasCard = (c: Card) => c.id.endsWith(":圣诞节");

let christmas: Promise<void> | null = null;
/** 圣诞信每年只有一封：节日卡片和圣诞活动共用这一份 */
export function writeChristmasCard(characterId: string, year = new Date().getFullYear()) {
  const date = `${year}-12-25`;
  const id = `${date}:圣诞节`;
  if (loadCards().some(c => c.id === id)) return Promise.resolve();
  christmas ??= (async () => {
    // 上一版单独存的 TA 来信，直接并进来
    let old: { year: number; characterId: string; text: string; opened?: boolean } | undefined;
    try { old = JSON.parse(kvGet("xmas-ta-letters-v1") || "[]").find((l: { year: number }) => l.year === year); } catch { /* 没有旧数据 */ }
    // 离线推送已经写进聊天的祝福，直接拿来用
    const session = directSessions().find(s => s.contactId === characterId);
    const pushed = session && loadChatMessages(session.id).find(m => m.role === "assistant"
      && Date.parse(m.createdAt) >= nineAm(new Date(year, 11, 25)) && m.content.includes(mark("圣诞节")));
    cancelCardPush(id);
    const text = old?.text || pushed?.content.replace(mark("圣诞节"), "").trim()
      || await ask(characterId, "圣诞节到了，请你主动给我写一封信，约 200 字，真诚自然，不要编造没发生过的事。只输出正文。");
    if (!loadCards().some(c => c.id === id)) {
      saveCards([...loadCards(), { id, characterId: old?.characterId ?? characterId, title: "圣诞节", icon: "🎄", date, text, opened: old?.opened }]);
    }
  })().finally(() => { christmas = null; });
  return christmas;
}

/** 不等节日，现在就请 TA 写一封 */
export async function askLetter(characterId: string) {
  const date = iso(new Date());
  const text = await ask(characterId, "此刻请以你的身份给我写一封短信，80~150字，真诚自然，不要编造没发生过的事。只输出正文。");
  saveCards([...loadCards(), { id: `${date}:ask:${Date.now()}`, characterId, title: "想你的时候", icon: "🕯️", date, text }]);
}

const wakeId = (cardId: string) => `card:${cardId}`;
const mark = (title: string) => `【${title}】`;
const nineAm = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9).getTime();
const dayOffset = (n: number) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return d; };
export const cancelCardPush = (cardId: string) => cancelBailoutKey(`timedwake:${wakeId(cardId)}`);

/** 给未来 30 天的卡片挂服务端定时推送，应用关着也能收到。返回给界面看的状态 */
export async function armCardPushes(): Promise<string> {
  if (!isKvHydrated()) return "数据还在加载";
  let ok = 0, reason = "";
  for (let i = 0; i <= 30; i++) {
    const day = dayOffset(i);
    const fireAt = nineAm(day);
    if (fireAt <= Date.now()) continue;
    for (const d of dueOn(day)) {
      const session = directSessions().find(s => s.contactId === d.characterId);
      if (!session || loadCards().some(c => c.id === d.id)) continue;
      const result = await armTimedWakeBailout({
        id: wakeId(d.id), sessionId: session.id, characterId: d.characterId, fireAt, createdAt: Date.now(), source: "user",
        intent: `今天是${d.title}。一定要发消息：第一行写${mark(d.title)}，接着写一段 80~150 字的祝福，不要换行分段。`,
      });
      if (result.ok) ok++; else reason = result.reason ?? "预约失败";
    }
  }
  return reason ? `已预约 ${ok} 条离线推送，有失败：${reason}` : `已预约 ${ok} 条离线推送（未来 30 天）`;
}

const openedAt = Date.now();
const LETTER_NOTICE = /^\S+ 给你寄了一封「.+」的信，拆开屏幕上的信封看看吧。（也收在「手记 · 节日卡片」里）$/;

/** 旧版本以角色气泡发出的来信提示，改为系统提示 */
function migrateLetterNotices() {
  for (const s of directSessions()) {
    for (const m of loadChatMessages(s.id)) {
      if (m.role === "assistant" && LETTER_NOTICE.test(m.content)) updateChatMessage(m.id, { role: "system" });
    }
  }
}
let running = false;
export async function deliverCards() {
  if (running || !isKvHydrated()) return;
  running = true;
  try {
    migrateLetterNotices();
    // 往前多看 3 天，没打开应用时漏掉的会补发
    for (let i = -3; i <= 0; i++) {
      const day = dayOffset(i);
      const date = iso(day);
      const fireAt = nineAm(day);
      for (const d of dueOn(day)) {
        if (loadCards().some(c => c.id === d.id)) continue;
        const session = directSessions().find(s => s.contactId === d.characterId);
        if (!session) continue;
        if (d.title === "圣诞节" && d.id === `${date}:圣诞节`) {
          try { await writeChristmasCard(d.characterId, day.getFullYear()); sendBrowserNotification("圣诞节：你收到一封信"); }
          catch { /* 下次检查或打开圣诞来信时再写 */ }
          continue;
        }
        let text = "";
        let pushed = false;
        if (Date.now() >= fireAt) {
          // 推送可能已经把祝福写进聊天了，刚打开应用时先等它合并进来
          if (Date.now() - openedAt < 45_000) continue;
          const hit = loadChatMessages(session.id).find(m => m.role === "assistant"
            && Date.parse(m.createdAt) >= fireAt && m.content.includes(mark(d.title)));
          if (hit) {
            const from = Date.parse(hit.createdAt);
            text = loadChatMessages(session.id)
              .filter(m => m.role === "assistant" && Date.parse(m.createdAt) >= from && Date.parse(m.createdAt) < from + 60_000)
              .map(m => m.content.replace(mark(d.title), "").trim()).filter(Boolean).join("\n");
            pushed = Boolean(text);
          }
        }
        cancelCardPush(d.id);
        if (!text) {
          try {
            text = await ask(d.characterId, `${date} 是${d.title}。请以你的身份给我写一张卡片，80~150字，真诚自然，不要编造没发生过的事。只输出正文。`);
          } catch {
            text = `${d.title}快乐。今天也想把好心情分给你，愿你被温柔对待。`;
          }
        }
        saveCards([...loadCards(), { ...d, date, text }]);
        if (!pushed) {
          pushChatMessage({ sessionId: session.id, role: "system", content: `${d.icon} 给你寄了一封「${d.title}」的信，拆开屏幕上的信封看看吧。（也收在「手记 · 节日卡片」里）` });
          sendBrowserNotification(`${d.title}：你收到一封信`);
        }
      }
    }
  } finally { running = false; }
}
