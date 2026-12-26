// 一起听：记录当前和哪个角色一起听什么，供聊天提示词读取
import { kvGet, kvSet } from "./kv-db";

type Now = { characterId: string; title: string; artist: string; lines: string[] };
let now: Now | null = null;

let stopped = ""; // 刚暂停或结束一起听的角色 id
export const setListening = (value: Now | null, markStopped = true) => {
    // 换歌时记一笔，供关系年报和回忆页统计
    if (value && (value.characterId !== now?.characterId || value.title !== now?.title)) {
        recordListen(value.characterId, value.title, value.artist);
    }
    if (value) stopped = "";
    else if (now && markStopped) stopped = now.characterId;
    now = value;
};

export type ListenEntry = { characterId: string; title: string; artist: string; at: number };

export const loadListenHistory = (): ListenEntry[] => JSON.parse(kvGet("listen-history-v1") || "[]");

/** 每个角色第一次一起听的歌；单独存，历史超过上限被裁掉也不会丢 */
export const loadFirstListens = (): Record<string, ListenEntry> => {
    const first: Record<string, ListenEntry> = JSON.parse(kvGet("listen-first-v1") || "{}");
    for (const entry of loadListenHistory()) {
        if (!first[entry.characterId] || entry.at < first[entry.characterId].at) first[entry.characterId] = entry;
    }
    return first;
};

export function recordListen(characterId: string, title: string, artist: string) {
    const list = loadListenHistory();
    const last = [...list].reverse().find(e => e.characterId === characterId);
    // 暂停后继续播放不重复计次
    if (last && last.title === title && last.artist === artist && Date.now() - last.at < 10 * 60_000) return;
    const entry = { characterId, title, artist, at: Date.now() };
    const first = loadFirstListens();
    first[characterId] ??= entry;
    kvSet("listen-first-v1", JSON.stringify(first));
    kvSet("listen-history-v1", JSON.stringify([...list, entry].slice(-3000)));
}

export function listeningPrompt(characterId: string): string {
    if (stopped === characterId) return "刚才和对方一起听的歌已经暂停或结束，现在没有在播放。不要说还在放、还在听。";
    if (!now || now.characterId !== characterId) return "";
    return `你正在和对方一起听歌：《${now.title}》- ${now.artist}。`
        + (now.lines.length ? `刚唱过的歌词：${now.lines.join(" / ")}。` : "")
        + "你能感受到此刻在听这首歌，可以自然地聊它，不必每句都提，也不要大段引用歌词。想换歌给对方听时，单独一行写 [音乐:歌名-歌手]。";
}
