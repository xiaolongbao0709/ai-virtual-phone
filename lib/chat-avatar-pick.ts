// 角色从用户发来的图片里挑头像（仅单聊）
import { loadCharacters, saveCharacters } from "./character-storage";
import { recordAvatarChange } from "./avatar-history";
import type { Character } from "./character-types";
import type { ChatMessage } from "./chat-storage";

const TAG = /[\[【]\s*换头像\s*(?:[:：]\s*(\d+))?\s*[\]】]/g;
const pending = new Map<string, string[]>();

/** 记录本轮用户新发的图片；有图时返回给角色的提示词，否则返回 null */
export function prepareAvatarPick(characterId: string, history: ChatMessage[]): string | null {
    const urls: string[] = [];
    for (let i = history.length - 1; i >= 0; i--) {
        const m = history[i];
        if (m.role === "assistant") break;
        const isImage = m.mediaType === "image"
            || (m.mediaType === "media_file" && m.mediaData?.fileType === "image");
        if (m.role === "user" && isImage && m.mediaUrl) urls.unshift(m.mediaUrl);
    }
    if (!urls.length) { pending.delete(characterId); return null; }
    pending.set(characterId, urls);
    return `用户刚发来 ${urls.length} 张图片。请按你自己的性格和审美判断：如果你看到了图片内容，并且真心想把其中一张当作你的头像，就在回复末尾单独一行写 [换头像:序号]（按发送顺序从 1 开始），并在对话里自然地提一下。不喜欢或不合适就不要写，照常聊天即可，不必每次都换。`;
}

/** 处理回复里的换头像标记：返回去掉标记的文本，以及换好头像的角色 */
export async function applyAvatarPick(
    characterId: string,
    text: string,
    resolveImage: (ref: string) => Promise<string | null>,
): Promise<{ text: string; character?: Character }> {
    const match = new RegExp(TAG.source).exec(text);
    if (!match) return { text };
    const cleaned = text.replace(TAG, "").trim();
    const urls = pending.get(characterId);
    if (!urls) return { text: cleaned };
    pending.delete(characterId);
    const ref = urls[Number(match[1] || urls.length) - 1] ?? urls[urls.length - 1];
    try {
        const source = await resolveImage(ref);
        if (!source) return { text: cleaned };
        const avatar = await toSquare(source);
        recordAvatarChange(characterId, loadCharacters().find(c => c.id === characterId)?.avatar, avatar);
        const chars = loadCharacters().map(c => c.id === characterId ? { ...c, avatar } : c);
        saveCharacters(chars);
        return { text: cleaned, character: chars.find(c => c.id === characterId) };
    } catch (err) {
        console.warn("[avatar-pick] 换头像失败", err);
        return { text: cleaned };
    }
}

/** 居中裁成正方形并缩小，避免头像占用太多存储 */
function toSquare(src: string): Promise<string> {
    return new Promise(resolve => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
            try {
                const side = Math.min(img.width, img.height);
                const canvas = document.createElement("canvas");
                canvas.width = canvas.height = Math.min(side, 384);
                canvas.getContext("2d")!.drawImage(
                    img, (img.width - side) / 2, (img.height - side) / 2, side, side,
                    0, 0, canvas.width, canvas.height,
                );
                resolve(canvas.toDataURL("image/jpeg", 0.85));
            } catch { resolve(src); }
        };
        img.onerror = () => resolve(src);
        img.src = src;
    });
}
