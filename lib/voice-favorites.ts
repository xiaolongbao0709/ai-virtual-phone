// 收藏的语音：音频单独存一份，删掉聊天记录也还能播，同一角色同样的话不再重新合成
import { downloadFile } from "./download-utils";
import { kvGet, kvSet } from "./kv-db";

export type VoiceFavorite = { id: string; characterId?: string; name: string; text: string; audio: string; savedAt: number };
const KEY = "voice-favorites";

export function loadVoiceFavorites(): VoiceFavorite[] {
    try { return JSON.parse(kvGet(KEY) || "[]"); } catch { return []; }
}
export const isVoiceFavorite = (id: string) => loadVoiceFavorites().some(f => f.id === id);
export const findVoiceFavorite = (characterId: string, text: string) =>
    loadVoiceFavorites().find(f => f.characterId === characterId && f.text === text);
export function removeVoiceFavorite(id: string) {
    kvSet(KEY, JSON.stringify(loadVoiceFavorites().filter(f => f.id !== id)));
}
export function addVoiceFavorite(favorite: VoiceFavorite) {
    kvSet(KEY, JSON.stringify([favorite, ...loadVoiceFavorites().filter(f => f.id !== favorite.id)]));
}

/** 把语音存成手机文件，返回给用户看的提示 */
export async function downloadVoice(audio: string, text: string): Promise<string> {
    const blob = await (await fetch(audio)).blob();
    const ext = /wav/.test(blob.type) ? "wav" : /ogg/.test(blob.type) ? "ogg" : /webm/.test(blob.type) ? "webm" : /mp4|aac/.test(blob.type) ? "m4a" : "mp3";
    await downloadFile(blob, `语音-${text.replace(/[\\/:*?"<>|\s]+/g, "").slice(0, 16) || Date.now()}.${ext}`);
    // 安卓安装包的内置网页通常不接收下载
    return /; wv\)/.test(navigator.userAgent) ? "如果下载里找不到，请用手机浏览器打开本站再下载" : "已开始下载";
}
