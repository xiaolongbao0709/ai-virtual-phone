// 角色换下来的旧头像，方便换回来
import { kvGet, kvSet } from "./kv-db";

const LIMIT = 5;
const key = (characterId: string) => `avatar-history:${characterId}`;

export function loadAvatarHistory(characterId: string): string[] {
    try {
        const list: unknown = JSON.parse(kvGet(key(characterId)) || "[]");
        return Array.isArray(list) ? list.filter((v): v is string => typeof v === "string") : [];
    } catch { return []; }
}

/** 换头像时调用：旧的进历史，新的从历史里拿掉 */
export function recordAvatarChange(characterId: string, previous: string | null | undefined, next: string) {
    const list = [previous, ...loadAvatarHistory(characterId)]
        .filter((v): v is string => !!v && v !== next);
    kvSet(key(characterId), JSON.stringify([...new Set(list)].slice(0, LIMIT)));
}
