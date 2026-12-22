import { kvGet, kvSet } from "@/lib/kv-db";

export const BUBBLE_STORE = "beautify-bubbles";
export type Side = "assistant" | "user";
export type Box = [number, number, number, number]; // 上 右 下 左
export type Bubble = { src: string; w: number; h: number; slice: Box; pad: Box; scale: number; color: string; font: number };
export type Bubbles = Partial<Record<Side, Bubble>>;

export type BubblePreset = { id: string; name: string; bubble: Bubble };
const PRESET_STORE = "beautify-bubble-presets";

export function loadPresets(): BubblePreset[] {
    try { const list = JSON.parse(kvGet(PRESET_STORE) || "[]"); return Array.isArray(list) ? list : []; } catch { return []; }
}
export function savePresets(list: BubblePreset[]) { kvSet(PRESET_STORE, JSON.stringify(list)); }

export function loadBubbles(): Bubbles {
    try { return JSON.parse(kvGet(BUBBLE_STORE) || "{}"); } catch { return {}; }
}

export function bubbleRule(selector: string, b: Bubble): string {
    const px = (box: number[]) => box.map(n => `${n}px`).join(" ");
    const [t, r, bt, l] = b.slice.map(n => Math.round(n / b.scale * 10) / 10);
    return `${selector}{background:transparent!important;border:0 solid transparent!important;border-radius:0!important;box-shadow:none!important;overflow:visible!important;box-sizing:border-box;`
        + `border-image-source:url("${b.src}")!important;border-image-slice:${b.slice.join(" ")} fill!important;border-image-width:${px([t, r, bt, l])}!important;border-image-repeat:stretch!important;`
        + `padding:${px(b.pad)}!important;min-width:${l + r}px;min-height:${t + bt}px;color:${b.color}!important;font-size:calc(${b.font}px*var(--app-text-scale,1))!important}`
        + `${selector}::before,${selector}::after{display:none!important}`;
}

export function chatBubbleCSS(): string {
    const all = loadBubbles();
    return (["assistant", "user"] as const).map(side => all[side]
        ? bubbleRule(`.chat-room-wrapper .chat-bubble-role-${side}:not(.chat-bubble-media)`, all[side]!) : "").join("");
}

// 读取点九图：上/左黑线是拉伸区，下/右黑线是文字区。没有黑线的图按三等分处理
export async function parseNinePatch(file: File, side: Side): Promise<{ bubble: Bubble; marked: boolean }> {
    const img = await createImageBitmap(file);
    const { width: W, height: H } = img;
    if (W < 3 || H < 3 || W > 1024 || H > 1024) throw new Error("图片边长需要在 3 到 1024 像素之间");
    const canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, W, H).data;
    const black = (x: number, y: number) => { const i = (y * W + x) * 4; return data[i + 3] > 250 && data[i] + data[i + 1] + data[i + 2] < 10; };
    const span = (len: number, at: (i: number) => boolean) => {
        const hit = Array.from({ length: len - 2 }, (_, i) => i).filter(i => at(i + 1));
        return hit.length ? [hit[0], len - 3 - hit[hit.length - 1]] : null; // 两端留白
    };
    const sx = span(W, x => black(x, 0)), sy = span(H, y => black(0, y));
    const marked = !!(sx && sy);
    const cut = marked ? 1 : 0;
    const w = W - cut * 2, h = H - cut * 2;
    const out = document.createElement("canvas");
    out.width = w; out.height = h;
    out.getContext("2d")!.drawImage(canvas, cut, cut, w, h, 0, 0, w, h);
    const slice: Box = marked ? [sy![0], sx![1], sy![1], sx![0]] : [Math.floor(h / 3), Math.floor(w / 3), Math.floor(h / 3), Math.floor(w / 3)];
    const scale = 2;
    const px = (marked && span(W, x => black(x, H - 1))) || [slice[3], slice[1]];
    const py = (marked && span(H, y => black(W - 1, y))) || [slice[0], slice[2]];
    const pad = [py[0], px[1], py[1], px[0]].map(n => Math.round(n / scale)) as Box;
    return { marked, bubble: { src: out.toDataURL("image/png"), w, h, slice, pad, scale, color: side === "user" ? "#ffffff" : "#222222", font: 13.5 } };
}
