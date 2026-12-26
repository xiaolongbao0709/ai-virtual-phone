// 角色每日推歌：应用打开时检查，每个开启的角色每天私聊发一次
import { kvGet, kvSet } from "./kv-db";
import { loadCharacters } from "./character-storage";
import { createOrGetSession, pushChatMessage } from "./chat-storage";
import { askCharacter, recentChat } from "./character-voice";

type State = { on: boolean; lastDate?: string; sent?: string[] };

export const loadDailySong = (): Record<string, State> => JSON.parse(kvGet("daily-song-v1") || "{}");
const patch = (id: string, value: Partial<State>) => {
    const all = loadDailySong();
    all[id] = { ...all[id], on: all[id]?.on ?? false, ...value };
    kvSet("daily-song-v1", JSON.stringify(all));
};
export const setDailySong = (id: string, on: boolean) => patch(id, { on });

const today = () => new Date().toLocaleDateString("sv-SE");
let running = false;
/** 失败后隔一小时再试，避免每分钟消耗一次接口 */
const retryAfter: Record<string, number> = {};

export async function deliverDailySongs(): Promise<void> {
    if (running) return;
    running = true;
    try {
        for (const character of loadCharacters()) {
            const state = loadDailySong()[character.id];
            if (!state?.on || state.lastDate === today() || (retryAfter[character.id] ?? 0) > Date.now()) continue;
            try {
                const sent = state.sent ?? [];
                const raw = await askCharacter(character,
                    "今天你想按自己的性格和口味给对方推一首歌。选一首真实存在的歌。只输出 JSON：{\"title\":\"歌名\",\"artist\":\"歌手\",\"reason\":\"一句话，用你的口吻说为什么想让对方听\"}",
                    `今天是 ${today()}。\n最近的聊天：\n${recentChat(character.id)}\n推过的歌（不要重复）：${sent.join("、") || "无"}`);
                const song = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
                const title = String(song.title || "").trim(), artist = String(song.artist || "").trim(), reason = String(song.reason || "").trim();
                if (!title || !reason) throw new Error("推歌内容不完整");
                if (!loadDailySong()[character.id]?.on) continue;
                const sessionId = createOrGetSession(character.id).id;
                pushChatMessage({ sessionId, role: "assistant", content: reason });
                pushChatMessage({
                    sessionId, role: "assistant", content: "", mediaType: "music_share",
                    mediaData: { musicTitle: title, musicArtist: artist, label: `${title} - ${artist}` },
                });
                patch(character.id, { lastDate: today(), sent: [...sent, `${title}-${artist}`].slice(-30) });
            } catch (error) {
                retryAfter[character.id] = Date.now() + 3600_000;
                console.warn("[DailySong]", character.name, error);
            }
        }
    } finally {
        running = false;
    }
}
