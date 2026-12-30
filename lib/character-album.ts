// 角色相册分组：角色在聊天里用 [相册:名称] 发出这里的图片/视频/音频
import { getInternalCapability } from "./internal-capability-storage";

export type AlbumItem = { id: string; characterId: string; name: string; type: "image" | "video" | "audio"; url: string; note?: string };

let cache: AlbumItem[] = [];

function db<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
    return new Promise((ok, fail) => {
        const open = indexedDB.open("character-album", 1);
        open.onupgradeneeded = () => { open.result.createObjectStore("a", { keyPath: "id" }); };
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
            const tx = open.result.transaction("a", mode);
            const req = run(tx.objectStore("a"));
            tx.oncomplete = () => { open.result.close(); ok(req.result as T); };
            tx.onerror = () => fail(tx.error);
            // 空间不足时只触发 abort，不接住的话界面会一直卡在“添加中”
            tx.onabort = () => { open.result.close(); fail(tx.error?.name === "QuotaExceededError" ? new Error("存储空间不足") : tx.error); };
        };
    });
}

export async function loadAlbum(): Promise<AlbumItem[]> {
    cache = await db<AlbumItem[]>("readonly", s => s.getAll());
    return cache;
}
if (typeof indexedDB !== "undefined") void loadAlbum().catch(() => {});

export async function addAlbumItem(characterId: string, rawName: string, blob: Blob): Promise<void> {
    const type = (["image", "video", "audio"] as const).find(t => blob.type.startsWith(t));
    if (!type) throw new Error("只支持图片、视频、音频");
    const base = rawName.replace(/\.\w+$/, "").replace(/[[\]:：\n]/g, "").trim() || "未命名";
    let name = base;
    for (let n = 2; cache.some(i => i.name === name); n++) name = `${base}${n}`;
    const url = await new Promise<string>((ok, fail) => {
        const r = new FileReader();
        const tooBig = () => fail(new Error("文件太大，浏览器读不进来"));
        r.onload = () => r.result ? ok(String(r.result)) : tooBig();
        r.onerror = tooBig;
        r.readAsDataURL(blob);
    });
    await db("readwrite", s => s.put({ id: `${Date.now()}-${Math.random()}`, characterId, name, type, url }));
    await loadAlbum();
}

export async function removeAlbumItem(id: string): Promise<void> {
    await db("readwrite", s => s.delete(id));
    await loadAlbum();
}

export async function setAlbumNote(item: AlbumItem, note: string): Promise<void> {
    await db("readwrite", s => s.put({ ...item, note: note.slice(0, 800) }));
    await loadAlbum();
}

// 模型有时会带上“（图片）”之类的后缀，匹配时去掉
export const findAlbumItem = (name: string) => cache.find(i => i.name === name)
    ?? cache.find(i => i.name === name.replace(/\s*[（(](?:图片|视频|音频)[^）)]*[）)]\s*$/, ""));

export function albumPrompt(characterId: string): string {
    const capability = getInternalCapability("character_album");
    if (capability && (!capability.enabled || capability.mode === "off")) return "";
    const list = cache.filter(i => i.characterId === characterId)
        .map(i => `${i.name}（${{ image: "图片", video: "视频", audio: "音频" }[i.type]}${i.note ? `，内容：${i.note}` : ""}）`);
    return list.length
        ? `你的相册里有这些内容：${list.join("、")}。想发给对方时，单独一行写 [相册:名称]，名称照抄。只在聊天情境合适时发送，不要编造名称。`
        : "";
}
