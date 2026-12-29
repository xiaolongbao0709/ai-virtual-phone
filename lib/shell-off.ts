// 关闭手机外壳：去掉边框、灵动岛和模拟状态栏，铺满屏幕；安装包里同时隐藏系统栏
const KEY = "shell-off-v1";
const FULL_KEY = "shell-off-full-v1";
type ImmersivePlugin = { setImmersive?: (options: { enabled: boolean; full: boolean }) => Promise<void> };

export const isBarHidden = () => {
    try { return localStorage.getItem(FULL_KEY) === "1"; } catch { return false; }
};

export function setBarHidden(hidden: boolean) {
    localStorage.setItem(FULL_KEY, hidden ? "1" : "0");
    applyShellOff();
}

export const isShellOff = () => {
    try { return localStorage.getItem(KEY) === "1"; } catch { return false; }
};

export function applyShellOff(off: boolean = isShellOff()) {
    document.documentElement.toggleAttribute("data-noshell", off);
    const plugin = (window as Window & { Capacitor?: { Plugins?: { AppLock?: ImmersivePlugin } } }).Capacitor?.Plugins?.AppLock;
    // 旧安装包没有这个方法时忽略
    plugin?.setImmersive?.({ enabled: off, full: off && isBarHidden() }).catch(e => console.warn("[Shell]", e));
}

export function setShellOff(off: boolean) {
    localStorage.setItem(KEY, off ? "1" : "0");
    applyShellOff(off);
}
