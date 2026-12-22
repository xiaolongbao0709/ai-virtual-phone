// 聊天室背景：原图按原文件二进制保存；另存一份屏幕分辨率的副本用来显示，避免卡顿
import { deleteMediaRef, isMediaStoreRef, loadMediaBlob, storeMediaBlob } from "./media-cache-storage";
import { getChatImageFromIndexedDB } from "./chat-asset-storage";
import { loadChatSessions } from "./chat-storage";

const urls = new Map<string, string>(); // ref → 可直接显示的地址，避免重复读取和闪白

// 长边按屏幕物理像素算（竖图铺横屏时还要放大裁切，留一点余量），最多 3200
const displaySide = () => Math.min(3200, Math.max(1600, Math.round(Math.max(window.screen.width, window.screen.height) * (window.devicePixelRatio || 1) * 1.15)));

async function makeDisplayCopy(file: Blob): Promise<Blob | null> {
    if (file.type === "image/gif" || file.type === "image/svg+xml") return null; // 动图和矢量图直接用原文件
    try {
        const img = await createImageBitmap(file);
        const k = displaySide() / Math.max(img.width, img.height);
        if (k >= 1) { img.close(); return null; } // 本来就不大，直接用原图
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * k);
        canvas.height = Math.round(img.height * k);
        const ctx = canvas.getContext("2d");
        if (!ctx) { img.close(); return null; }
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        img.close();
        const type = file.type === "image/jpeg" ? "image/jpeg" : "image/webp"; // webp 保留透明度
        return await new Promise(done => canvas.toBlob(done, type, 0.92));
    } catch (e) {
        console.warn("[chat-background] 生成显示副本失败，改用原图", e);
        return null;
    }
}

export async function saveChatBackground(file: File): Promise<{ backgroundImage: string; backgroundOriginal: string }> {
    const original = await storeMediaBlob(file, file.type || "image/jpeg", "image");
    const copy = await makeDisplayCopy(file);
    const display = copy ? await storeMediaBlob(copy, copy.type, "image") : original;
    return { backgroundImage: display, backgroundOriginal: original };
}

/** 返回可放进 url() 的短地址；旧版背景（base64）也转成 blob 地址 */
export async function loadChatBackgroundUrl(ref: string): Promise<string | null> {
    if (ref.startsWith("http")) return ref;
    const cached = urls.get(ref);
    if (cached) return cached;
    let blob: Blob | undefined;
    if (isMediaStoreRef(ref)) blob = (await loadMediaBlob(ref))?.blob;
    else {
        const dataUrl = ref.startsWith("data:") ? ref : await getChatImageFromIndexedDB(ref);
        if (dataUrl) blob = await (await fetch(dataUrl)).blob();
    }
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    urls.set(ref, url);
    // 先解码好再交给页面，切换时不掉帧
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {});
    return url;
}

/** 更换或清除背景后删掉旧文件（仍被其他会话使用的保留） */
export async function releaseChatBackground(...refs: (string | undefined)[]) {
    const used = new Set(loadChatSessions().flatMap(s => [s.backgroundImage, s.backgroundOriginal]));
    for (const ref of new Set(refs)) {
        if (!ref || used.has(ref)) continue;
        const url = urls.get(ref);
        if (url) { URL.revokeObjectURL(url); urls.delete(ref); }
        await deleteMediaRef(ref).catch(() => {});
    }
}
