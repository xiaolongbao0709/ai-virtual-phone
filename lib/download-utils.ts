export type DownloadFileOptions = {
    disableNativeShare?: boolean;
    nativeShareOnly?: boolean;
    /** 仅安装包：弹出系统“另存为”，让用户自己选文件夹 */
    pickLocation?: boolean;
};

// picked：文件存到了用户自己选的位置；cancelled：用户在选择界面点了取消
export type SavedFile = { path: string; picked?: boolean; cancelled?: boolean };

export function isAndroidBrowser(): boolean {
    return typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
}

export function isIOSBrowser(): boolean {
    if (typeof navigator === "undefined") return false;
    const ua = navigator.userAgent || "";
    const platform = navigator.platform || "";
    return /iPad|iPhone|iPod/i.test(ua) || (platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

type SaveChunk = { id: string; name: string; data: string; first: boolean; last: boolean; pick?: boolean };

type NativeWindow = Window & { AndroidShell?: {
    saveFile?: (id: string, name: string, data: string, first: boolean, last: boolean) => string;
    pickSaveLocation?: (id: string, name: string) => void;
}; __floatSaved?: (id: string, result: string) => void; Capacitor?: {
    isNativePlatform?: () => boolean;
    Plugins?: { AppLock?: { saveFile?: (options: SaveChunk) => Promise<{ path?: string; picked?: boolean; cancelled?: boolean } | void> } };
} };

// 两种安装包都算：Capacitor 版，以及 android-shell 版（UA 带 FloatShell）
export const isApk = () => typeof window !== "undefined"
    && ((window as NativeWindow).Capacitor?.isNativePlatform?.() === true || /FloatShell\//.test(navigator.userAgent));

// 安装包里网页的“下载”不会生效，交给原生层写进手机。大备份分块传，避免内存爆掉
// 返回文件实际保存的位置。pickLocation 时先传完，再让用户选地方；旧安装包不支持选择，会照旧存到“下载/Float”
async function saveInApk(blob: Blob, name: string, pickLocation = false): Promise<SavedFile> {
    const plugin = (window as NativeWindow).Capacitor?.Plugins?.AppLock;
    const shell = (window as NativeWindow).AndroidShell;
    if (!plugin?.saveFile && !shell?.saveFile) throw new Error("这个安装包版本太旧，存不了文件。请重新打包，直接覆盖安装（不要卸载，否则数据会丢）。");
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const size = 512 * 1024;
    let path = "";
    for (let start = 0; start === 0 || start < blob.size; start += size) {
        const data = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
            reader.onerror = () => reject(new Error("读取文件失败"));
            reader.readAsDataURL(blob.slice(start, start + size));
        });
        const first = start === 0;
        // 选位置时最后要另发一次不带数据的指令：带着大块数据跳去系统界面容易崩
        const last = !pickLocation && start + size >= blob.size;
        if (plugin?.saveFile) {
            const result = await plugin.saveFile({ id, name, data, first, last });
            if (last) path = result?.path || `下载/Float/${name}`;
        } else {
            const result = shell!.saveFile!(id, name, data, first, last);
            if (result.startsWith("ERROR:")) throw new Error(`保存失败：${result.slice(6)}`);
            if (last) path = result;
        }
    }
    if (!pickLocation) return { path };

    if (plugin?.saveFile) {
        const result = await plugin.saveFile({ id, name, data: "", first: false, last: true, pick: true });
        return { path: result?.path || "", picked: result?.picked, cancelled: result?.cancelled };
    }
    if (shell!.pickSaveLocation) {
        const result = await new Promise<string>(resolve => {
            (window as NativeWindow).__floatSaved = (savedId, value) => { if (savedId === id) resolve(value); };
            shell!.pickSaveLocation!(id, name);
        });
        if (result.startsWith("ERROR:")) throw new Error(`保存失败：${result.slice(6)}`);
        return result ? { path: name, picked: true } : { path: "", cancelled: true };
    }
    const result = shell!.saveFile!(id, name, "", false, true);
    if (result.startsWith("ERROR:")) throw new Error(`保存失败：${result.slice(6)}`);
    return { path: result };
}

// 页面里还有不少地方直接用 <a download>，在安装包里统一接过来
let installed = false;
export function installApkDownload(): void {
    if (!isApk() || installed) return;
    installed = true;
    const proto = HTMLAnchorElement.prototype;
    const click = proto.click;
    const save = (a: HTMLAnchorElement) => {
        if (!a.hasAttribute("download") || !/^(blob|data):/.test(a.href)) return false;
        // fetch 要马上发起：调用方点完就可能回收这个地址
        fetch(a.href).then(res => res.blob()).then(blob => saveInApk(blob, a.download || "download"))
            .catch(error => window.alert(error instanceof Error ? error.message : "保存失败"));
        return true;
    };
    proto.click = function () { if (!save(this)) click.call(this); };
    document.addEventListener("click", event => {
        const a = (event.target as Element | null)?.closest?.("a");
        if (a && save(a)) event.preventDefault();
    });
}

export async function downloadFile(blob: Blob, filename: string, options: DownloadFileOptions = {}): Promise<SavedFile | void> {
    if (isApk()) return saveInApk(blob, filename, options.pickLocation);
    const url = URL.createObjectURL(blob);
    const anchorDownload = () => {
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
    };

    const shouldUseNativeShare = options.nativeShareOnly || (!options.disableNativeShare && isIOSBrowser());
    if (shouldUseNativeShare) {
        const file = new File([blob], filename, { type: blob.type || "application/octet-stream" });
        const canNativeShare = typeof navigator !== "undefined"
            && typeof navigator.share === "function"
            && typeof navigator.canShare === "function"
            && navigator.canShare({ files: [file] });
        if (canNativeShare) {
            try {
                await navigator.share({ files: [file] });
                setTimeout(() => URL.revokeObjectURL(url), 1000);
                return;
            } catch (err) {
                // User explicitly dismissed the share sheet → respect it, don't force a download.
                if (err instanceof DOMException && err.name === "AbortError") {
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                    return;
                }
                // Any other failure (webview without real file-share support, lost user
                // activation, etc.) is surfaced to the caller on iOS instead of opening
                // the blob URL, which can navigate away from the app.
            }
        }
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        throw new Error("当前浏览器没有成功打开系统分享，请在 Safari 中重试，或导出轻量备份后再试。");
    }

    anchorDownload();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadUrl(url: string, filename: string): Promise<void> {
    let blob: Blob | null = null;

    try {
        const res = await fetch(url);
        if (res.ok) blob = await res.blob();
    } catch { /* CORS or network error — try proxy */ }

    if (!blob && /^https?:\/\//.test(url)) {
        try {
            const res = await fetch("/api/tool-proxy", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ url, method: "GET" }),
            });
            if (res.ok) blob = await res.blob();
        } catch { /* proxy also failed */ }
    }

    if (blob) {
        await downloadFile(blob, filename);
    } else {
        const a = document.createElement("a");
        a.href = url;
        a.target = "_blank";
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
    }
}
