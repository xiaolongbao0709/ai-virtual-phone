// 角色相册分组：角色在聊天里用 [相册:名称] 发出这里的图片/视频/音频
import { getInternalCapability } from "./internal-capability-storage";

export type AlbumItem = { id: string; characterId: string; name: string; type: "image" | "video" | "audio"; url: string; note?: string; transcript?: string; blob?: Blob };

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

// 视频、音频直接存原始文件，地址在打开应用时临时生成（刷新后会变）
const urls = new Map<string, string>();

export async function loadAlbum(): Promise<AlbumItem[]> {
    const rows = await db<AlbumItem[]>("readonly", s => s.getAll());
    cache = rows.map(item => {
        if (!item.blob) return item;
        const url = urls.get(item.id) ?? URL.createObjectURL(item.blob);
        urls.set(item.id, url);
        return { ...item, url };
    });
    return cache;
}
if (typeof indexedDB !== "undefined") void loadAlbum().catch(() => {});

export async function addAlbumItem(characterId: string, rawName: string, blob: Blob): Promise<void> {
    const type = (["image", "video", "audio"] as const).find(t => blob.type.startsWith(t));
    if (!type) throw new Error("只支持图片、视频、音频");
    const base = rawName.replace(/\.\w+$/, "").replace(/[[\]:：\n]/g, "").trim() || "未命名";
    let name = base;
    for (let n = 2; cache.some(i => i.name === name); n++) name = `${base}${n}`;
    // 图片仍转成 data: 地址（角色识图和聊天记录要用）；视频、音频原样保存，不占内存也不变大
    const content = type !== "image" ? { blob } : { url: await new Promise<string>((ok, fail) => {
        const r = new FileReader();
        const tooBig = () => fail(new Error("图片太大，浏览器读不进来"));
        r.onload = () => r.result ? ok(String(r.result)) : tooBig();
        r.onerror = tooBig;
        r.readAsDataURL(blob);
    }) };
    // 请浏览器不要在空间紧张时自动清掉这些文件
    void navigator.storage?.persist?.().catch(() => {});
    await db("readwrite", s => s.put({ id: `${Date.now()}-${Math.random()}`, characterId, name, type, ...content }));
    await loadAlbum();
}

export async function removeAlbumItem(id: string): Promise<void> {
    await db("readwrite", s => s.delete(id));
    await loadAlbum();
}

export async function setAlbumNote(item: AlbumItem, note: string, transcript = item.transcript): Promise<void> {
    const { url, ...rest } = item;
    await db("readwrite", s => s.put({ ...rest, ...(item.blob ? {} : { url }), note: note.slice(0, 800), transcript }));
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
