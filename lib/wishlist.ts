import { kvGet, kvSet, isKvHydrated } from "./kv-db";
import { loadChatSessions, loadChatMessages } from "./chat-storage";
import { ask } from "./time-capsule";
import { parsePromise } from "./promise-time";
import { cancelReminder } from "./promise-remind";

export type Wish = {
  id: string; // 来源消息 id
  characterId: string; text: string; createdAt: string;
  doneAt?: number; scene?: string; removed?: boolean;
  when?: number; asked?: boolean; wakeId?: string; // 带时间的约定
};

const KEY = "wishlist-v1";
const PATTERN = /(下次|下回|改天|以后|有空|有机会)[^。！？!?~\n]{0,10}(想|要|一起|带你|带我|陪我|陪你)[^。！？!?~\n]{1,30}/;

export function loadWishes(): Wish[] {
  try { return JSON.parse(kvGet(KEY) || "[]"); } catch { return []; }
}
function save(list: Wish[]) { kvSet(KEY, JSON.stringify(list)); }
export function updateWish(id: string, patch: Partial<Wish>) {
  const old = loadWishes().find(w => w.id === id);
  // 做到了或删掉了，提醒一起取消
  if (old?.wakeId && (patch.removed || patch.doneAt)) cancelReminder(old.wakeId);
  save(loadWishes().map(w => w.id === id ? { ...w, ...patch } : w));
}

export function addWish(characterId: string, text: string) {
  save([...loadWishes(), { id: crypto.randomUUID(), characterId, text, createdAt: new Date().toISOString() }]);
}

export function scanWishes() {
  if (!isKvHydrated()) return;
  const list = loadWishes();
  const seen = new Set(list.map(w => w.id));
  const found: Wish[] = [];
  for (const s of loadChatSessions()) {
    if (s.isGroup) continue;
    for (const m of loadChatMessages(s.id, 200)) {
      if (seen.has(m.id) || (m.role !== "user" && m.role !== "assistant")) continue;
      // 只认还没过期的约定，翻旧记录不会冒出一堆
      const promise = parsePromise(m.content, new Date(m.createdAt).getTime());
      if (promise && promise.when > Date.now()) {
        found.push({ id: m.id, characterId: s.contactId, ...promise, createdAt: m.createdAt });
        continue;
      }
      if (m.role !== "user") continue;
      const hit = m.content.match(PATTERN);
      if (hit) found.push({ id: m.id, characterId: s.contactId, text: hit[0], createdAt: m.createdAt });
    }
  }
  if (found.length) save([...list, ...found]);
}

export async function completeWish(id: string) {
  const w = loadWishes().find(x => x.id === id);
  if (!w || w.scene) return;
  const doneAt = w.doneAt ?? Date.now();
  updateWish(id, { doneAt }); // 先盖章，剧情生成失败可重试
  const scene = await ask(w.characterId,
    `我们的约定「${w.text}」今天完成了。请以第二人称写一段当天的剧情（300字以内），符合你的性格和我们的关系。只输出剧情。`);
  updateWish(id, { scene });
}

if (typeof window !== "undefined") window.setInterval(scanWishes, 60_000);
