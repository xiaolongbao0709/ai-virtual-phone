// 排查“整页上移”用：记下键盘打开时的屏幕尺寸，在“更新日志”页底部显示
import { getUiScale, visibleHeight } from "./ui-scale";
import { getRuntimePwaDisplayMode } from "./pwa-display-mode";

export let keyboardSnapshot = "";

export function readScreen(): string {
    const view = window.visualViewport;
    const box = (selector: string) => {
        const r = document.querySelector(selector)?.getBoundingClientRect();
        return r ? `${Math.round(r.top)}/${Math.round(r.height)}` : "-";
    };
    return [
        `模式 ${getRuntimePwaDisplayMode()}`,
        `屏幕 ${window.screen.height}`, `窗口 ${window.innerHeight}`,
        `可视 ${Math.round(view?.height ?? 0)}+${Math.round(view?.offsetTop ?? 0)}`,
        `换算可视 ${Math.round(visibleHeight())}`, `缩放 ${getUiScale()}`,
        `滚动 ${Math.round(window.scrollY)}`,
        `上移 ${document.documentElement.style.getPropertyValue("--mobile-keyboard-lift") || "0"}`,
        `根 ${box(".app-root")}`, `壳 ${box(".phone-shell-wrap")}`,
    ].join("，");
}

export const saveKeyboardSnapshot = () => { keyboardSnapshot = readScreen(); };
