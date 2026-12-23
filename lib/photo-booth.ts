import { loadCharacters } from "./character-storage";
import { generateImageFromConfiguredApi, hasCharacterReferenceImage } from "./image-generation-service";
import { addAlbumItem } from "./character-album";

export const FRAMES = { 奶油白: "#fff8e7", 樱花粉: "#ffd1dc", 天空蓝: "#cde7ff", 胶片黑: "#222222" };
export const POSES = ["比心", "脸贴脸", "一起比耶", "背靠背", "摸头杀"];
export const STICKERS = ["💗", "✨", "🎀", "🌸", "⭐"];
export const W = 900;

export function canvas(height: number, bg: string) {
  const c = document.createElement("canvas");
  c.width = W; c.height = height;
  const g = c.getContext("2d")!;
  g.fillStyle = bg; g.fillRect(0, 0, W, height);
  return { c, g };
}
export const toBlob = (c: HTMLCanvasElement) => new Promise<Blob>((ok, fail) =>
  c.toBlob(b => b ? ok(b) : fail(new Error("导出图片失败")), "image/jpeg", 0.9));

export async function takePhoto(id: string, pose: string, frame: keyof typeof FRAMES = "奶油白", stickers: string[] = ["💗"], me = ""): Promise<string> {
    const character = loadCharacters().find(c => c.id === id);
    if (!character) throw new Error("找不到角色");
    const result = await generateImageFromConfiguredApi({
      characterId: id, useReferenceImage: hasCharacterReferenceImage(id),
      description: `大头贴合照，两个人：${character.name}，以及${me.trim() || "用户本人"}。姿势：${pose}。近景半身，看镜头，画面里不要文字和边框。`,
    });
    if (!result) throw new Error("请先在设置里开启图像生成");
    const img = new Image();
    img.src = result.dataUrl;
    await img.decode();
    const inner = W - 100;
    const h = Math.round(inner * img.height / img.width);
    const { c, g } = canvas(h + 180, FRAMES[frame]);
    g.drawImage(img, 50, 50, inner, h);
    g.font = "80px sans-serif"; g.textAlign = "center";
    const spots = [[70, 100], [W - 70, 100], [70, h + 60], [W - 70, h + 60], [W / 2, 80]];
    stickers.forEach((s, i) => g.fillText(s, spots[i][0], spots[i][1]));
    g.fillStyle = frame === "胶片黑" ? "#fff" : "#555";
    g.font = "36px sans-serif";
    g.fillText(`${character.name} & 我 · ${new Date().toLocaleDateString("zh-CN")}`, W / 2, h + 130);
    const blob = await toBlob(c);
    const url = c.toDataURL("image/jpeg", 0.9);
    await addAlbumItem(id, `合照-${pose}`, blob);
    return url;
}
