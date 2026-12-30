import { loadCharacters } from "./character-storage";
import { generateImageFromConfiguredApi, hasCharacterReferenceImage } from "./image-generation-service";
import { addAlbumItem } from "./character-album";
import type { ImageGenerationSettings } from "./settings-types";

export const FRAMES = { 灰烬: "#b7b4ae", 炭灰: "#33312f", 树皮: "#4a3a2c", 鸢黑: "#371e1e", 奶白: "#faf7f0", 樱粉: "#f6dde2" };
export const POSES = ["比心", "脸贴脸", "一起比耶", "背靠背", "摸头杀"];
export const SCENES = { 照相馆: "photo studio backdrop", 樱花树下: "under cherry blossoms", 海边黄昏: "beach at sunset", 游乐园: "amusement park", 雪夜街头: "snowy street at night", 家里沙发: "sitting on a sofa at home" };
export const STYLES = { 大头贴: "purikura photo, bright lighting", 胶片: "film photography, grain", 动漫: "anime style", 水彩: "watercolor painting", 写实: "photorealistic" };
const POSE_TAGS: Record<string, string> = { 比心: "making a heart with hands", 脸贴脸: "cheek to cheek", 一起比耶: "both doing peace sign", 背靠背: "back to back", 摸头杀: "headpat" };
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

export async function takePhoto(id: string, pose: string, frame: keyof typeof FRAMES = "灰烬", stickers: string[] = ["💗"], me = "",
  { scene = "照相馆", style = "大头贴", extra = "", settings }: { scene?: keyof typeof SCENES; style?: keyof typeof STYLES; extra?: string; settings?: ImageGenerationSettings } = {}): Promise<string> {
    const character = loadCharacters().find(c => c.id === id);
    if (!character) throw new Error("找不到角色");
    const result = await generateImageFromConfiguredApi({
      characterId: id, settings, useReferenceImage: hasCharacterReferenceImage(id),
      description: settings?.provider === "novelai"
        ? [ "2people, upper body, looking at viewer", POSE_TAGS[pose], SCENES[scene], STYLES[style], me.trim(), extra.trim() ].filter(Boolean).join(", ")
        : `${style}风格的合照，两个人：${character.name}，以及${me.trim() || "用户本人"}。场景：${scene}。姿势：${pose}。${extra.trim()}近景半身，看镜头，画面里不要文字和边框。`,
    });
    if (!result) throw new Error("生图没有配置好：请到设置的图像生成里检查开关、密钥和模型");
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
    g.fillStyle = ["灰烬", "奶白", "樱粉"].includes(frame) ? "#1f1e1d" : "#e8e5de";
    g.font = "36px sans-serif";
    g.fillText(`${character.name} & 我 · ${new Date().toLocaleDateString("zh-CN")}`, W / 2, h + 130);
    const blob = await toBlob(c);
    const url = c.toDataURL("image/jpeg", 0.9);
    await addAlbumItem(id, `合照-${pose}`, blob);
    return url;
}
