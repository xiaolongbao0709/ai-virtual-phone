// 界面大小：改视口缩放，整页一起重新排版
const KEY = "ui-scale-v1";
const OPTIONS = [0.8, 0.85, 0.9, 1, 1.1, 1.15, 1.2, 1.3];

// 只在手机上生效；电脑浏览器会忽略视口设置
const deviceWidth = () => Math.min(window.screen.width, window.screen.height);
export const uiScaleSupported = () =>
    typeof window !== "undefined" && window.matchMedia("(hover: none) and (pointer: coarse)").matches && deviceWidth() <= 500;
const inApk = () => (window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.() === true;

// 缩放后页面宽度要在 310–600 之间：太窄会挤坏，超过 600 会变成电脑版布局
const fits = (scale: number) => scale === 1 || (deviceWidth() / scale >= 310 && deviceWidth() / scale <= 600);
export const uiScaleOptions = () => OPTIONS.filter(fits);

export function getUiScale(): number {
    try {
        // 安装包默认缩到 80%，只改一次，之后仍可在“界面大小”里调
        if (inApk() && !localStorage.getItem("ui-scale-apk-80")) {
            localStorage.setItem(KEY, "0.8");
            localStorage.setItem("ui-scale-apk-80", "1");
        }
        const scale = Number(localStorage.getItem(KEY)) || 1;
        return OPTIONS.includes(scale) && fits(scale) ? scale : 1;
    } catch { return 1; }
}

// 安装包里由原生层做的缩放；网页里是 1
export function nativeScale(): number {
    const plugin = (window as Window & { Capacitor?: { Plugins?: { AppLock?: ScalePlugin } } }).Capacitor?.Plugins?.AppLock;
    return inApk() && plugin?.setUiScale ? getUiScale() : 1;
}

// 安装包缩小界面时，WebView 报的可视高度是缩放后的（页面高 1000，它报 800），
// 直接相减会把差出来的 200 当成键盘，整页被抬上去。换算回页面像素再用。
export function visibleHeight(): number {
    const height = window.visualViewport?.height ?? window.innerHeight;
    const scale = nativeScale();
    return scale < 1 ? Math.min(window.innerHeight, height / scale) : height;
}

// 安装包里原生层是否已经把页面缩到键盘上方：和同一宽度下见过的最大高度比。
// 两边都是页面像素，任何界面大小都适用。阈值 150 用来排除系统栏显隐。
let fullWidth = 0;
let fullHeight = 0;
export function nativeResized(): boolean {
    if (window.innerWidth !== fullWidth) { fullWidth = window.innerWidth; fullHeight = 0; }
    fullHeight = Math.max(fullHeight, window.innerHeight);
    return inApk() && fullHeight - window.innerHeight >= 150;
}

type ScalePlugin = { setUiScale?: (options: { scale: number }) => Promise<void> };

export function applyUiScale(scale: number = getUiScale()) {
    if (!uiScaleSupported()) return;
    // 安装包里由原生层缩放（WebView 常常忽略运行时改的视口）；旧安装包退回改视口
    const plugin = (window as Window & { Capacitor?: { Plugins?: { AppLock?: ScalePlugin } } }).Capacitor?.Plugins?.AppLock;
    if (inApk() && plugin?.setUiScale) {
        plugin.setUiScale({ scale }).then(() => applyViewport(1), () => applyViewport(scale));
        return;
    }
    applyViewport(scale);
}

function applyViewport(scale: number) {
    const meta = document.querySelector('meta[name="viewport"]');
    if (!meta) return;
    const size = scale === 1
        ? "width=device-width, initial-scale=1, maximum-scale=1"
        : `width=${Math.round(deviceWidth() / scale)}, initial-scale=${scale}, minimum-scale=${scale}, maximum-scale=${scale}`;
    meta.setAttribute("content", `${size}, user-scalable=no, viewport-fit=cover`);
}

export function setUiScale(scale: number) {
    localStorage.setItem(KEY, String(scale));
    applyUiScale(scale);
}

// 键盘弹起的手动调节。auto：自动计算后再加 offset；manual：只抬 offset。负数表示往下挪。
export type KeyboardAdjust = { mode: "auto" | "manual"; offset: number };
const KEYBOARD_KEY = "keyboard-adjust-v1";
export function getKeyboardAdjust(): KeyboardAdjust {
    try {
        const saved = JSON.parse(localStorage.getItem(KEYBOARD_KEY) || "{}");
        const offset = Number(saved.offset) || 0;
        return { mode: saved.mode === "manual" ? "manual" : "auto", offset: Math.max(-300, Math.min(400, offset)) };
    } catch { return { mode: "auto", offset: 0 }; }
}
export function setKeyboardAdjust(value: KeyboardAdjust) {
    try { localStorage.setItem(KEYBOARD_KEY, JSON.stringify(value)); } catch { }
}
