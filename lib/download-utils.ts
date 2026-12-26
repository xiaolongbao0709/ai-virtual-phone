export type DownloadFileOptions = {
    disableNativeShare?: boolean;
    nativeShareOnly?: boolean;
    useNativeSave?: boolean;
};

type AndroidShellDownloadBridge = {
    beginFileSave: (filename: string) => boolean;
    appendFileChunk: (base64: string) => boolean;
    finishFileSave: () => boolean;
    cancelFileSave: () => void;
};

function hasAndroidShellFileSave(bridge: unknown): bridge is AndroidShellDownloadBridge {
    if (!bridge || typeof bridge !== "object") return false;
    const candidate = bridge as Partial<AndroidShellDownloadBridge>;
    return typeof candidate.beginFileSave === "function"
        && typeof candidate.appendFileChunk === "function"
        && typeof candidate.finishFileSave === "function"
        && typeof candidate.cancelFileSave === "function";
}

async function saveWithAndroidShell(blob: Blob, filename: string, bridge: AndroidShellDownloadBridge): Promise<void> {
    if (!bridge.beginFileSave(filename)) throw new Error("无法创建备份文件，请重试。");
    try {
        const chunkSize = 48 * 1024;
        for (let offset = 0; offset < blob.size; offset += chunkSize) {
            const bytes = new Uint8Array(await blob.slice(offset, offset + chunkSize).arrayBuffer());
            let binary = "";
            for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
            if (!bridge.appendFileChunk(btoa(binary))) throw new Error("备份写入失败，请重试。");
        }
        if (!bridge.finishFileSave()) throw new Error("无法打开系统文件保存窗口，请重试。");
    } catch (error) {
        bridge.cancelFileSave();
        throw error;
    }
}

export function isAndroidBrowser(): boolean {
    return typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
}

export function isIOSBrowser(): boolean {
    if (typeof navigator === "undefined") return false;
    const ua = navigator.userAgent || "";
    const platform = navigator.platform || "";
    return /iPad|iPhone|iPod/i.test(ua) || (platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export async function downloadFile(blob: Blob, filename: string, options: DownloadFileOptions = {}): Promise<void> {
    const shell = typeof window !== "undefined"
        ? (window as Window & { AndroidShell?: AndroidShellDownloadBridge }).AndroidShell
        : undefined;
    if (options.useNativeSave && shell) {
        if (!hasAndroidShellFileSave(shell)) {
            throw new Error("当前 Float APK 版本较旧，不支持直接保存备份。请安装最新版 APK 后重试。");
        }
        await saveWithAndroidShell(blob, filename, shell);
        return;
    }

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
