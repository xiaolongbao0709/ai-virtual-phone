// 一起听：记录当前和哪个角色一起听什么，供聊天提示词读取
import { kvGet, kvSet } from "./kv-db";

type Now = { characterId: string; title: string; artist: string; lines: string[] };
let now: Now | null = null;

export const setListening = (value: Now | null) => {
    // 换歌时记一笔，供关系年报统计
    if (value && (value.characterId !== now?.characterId || value.title !== now?.title)) {
        const list = JSON.parse(kvGet("listen-history-v1") || "[]");
        list.push({ characterId: value.characterId, title: value.title, artist: value.artist, at: Date.now() });
        kvSet("listen-history-v1", JSON.stringify(list.slice(-3000)));
    }
    now = value;
};

export function listeningPrompt(characterId: string): string {
    if (!now || now.characterId !== characterId) return "";
    return `你正在和对方一起听歌：《${now.title}》- ${now.artist}。`
        + (now.lines.length ? `刚唱过的歌词：${now.lines.join(" / ")}。` : "")
        + "你能感受到此刻在听这首歌，可以自然地聊它，不必每句都提，也不要大段引用歌词。想换歌给对方听时，单独一行写 [音乐:歌名-歌手]。";
}
