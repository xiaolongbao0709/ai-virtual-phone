// 图片压缩、实况图解析
function readDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result as string);
        r.onerror = () => reject(r.error);
        r.readAsDataURL(blob);
    });
}

function draw(source: CanvasImageSource, w: number, h: number, max: number, square: boolean): string {
    const side = Math.min(w, h);
    const sw = square ? side : w, sh = square ? side : h;
    const scale = Math.min(1, max / Math.max(sw, sh));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(sw * scale);
    canvas.height = Math.round(sh * scale);
    canvas.getContext("2d")!.drawImage(source, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.85);
}

export async function compressImage(file: Blob, max = 1600, square = false): Promise<string> {
    const src = await readDataUrl(file);
    if (file.type === "image/gif" && !square) return src;
    return new Promise(resolve => {
        const img = new Image();
        img.onload = () => resolve(draw(img, img.width, img.height, max, square));
        img.onerror = () => resolve(src);
        img.src = src;
    });
}

export type PickedPhoto = { image: string; video?: Blob };

/** 取视频第一帧当封面 */
function videoCover(video: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const el = document.createElement("video");
        const url = URL.createObjectURL(video);
        const done = (fn: () => void) => { clearTimeout(timer); fn(); URL.revokeObjectURL(url); };
        const timer = setTimeout(() => done(() => reject(new Error("视频读取超时"))), 8000);
        el.muted = true;
        el.playsInline = true;
        el.preload = "auto";
        el.onloadeddata = () => { el.currentTime = 0.1; };
        el.onseeked = () => done(() => resolve(draw(el, el.videoWidth, el.videoHeight, 1600, false)));
        el.onerror = () => done(() => reject(new Error("无法读取这个视频")));
        el.src = url;
        el.load();
    });
}

/** 安卓动态照片：JPEG 尾部内嵌一段 MP4 */
async function embeddedVideo(file: File): Promise<Blob | undefined> {
    if (!/jpe?g/i.test(file.type)) return undefined;
    const b = new Uint8Array(await file.arrayBuffer());
    for (let i = b.length - 8; i > 4; i--) {
        if (b[i] === 0x66 && b[i + 1] === 0x74 && b[i + 2] === 0x79 && b[i + 3] === 0x70 && b[i - 4] === 0) {
            return file.slice(i - 4, file.size, "video/mp4");
        }
    }
    return undefined;
}

/** 同名（或刚好一张图一个视频）的照片和视频合成一张实况图 */
export async function pickPhotos(files: File[]): Promise<PickedPhoto[]> {
    const base = (f: File) => f.name.replace(/\.[^.]+$/, "").toLowerCase();
    const images = files.filter(f => f.type.startsWith("image/"));
    const videos = files.filter(f => f.type.startsWith("video/"));
    if (videos.some(v => v.size > 10 * 1024 * 1024)) throw new Error("单个视频不能超过 10MB");
    const single = images.length === 1 && videos.length === 1;
    const result: PickedPhoto[] = [];
    for (const f of images) {
        const i = single ? 0 : videos.findIndex(v => base(v) === base(f));
        const video = i >= 0 && videos[i] ? videos.splice(i, 1)[0] : await embeddedVideo(f);
        result.push({ image: await compressImage(f), video });
    }
    for (const v of videos) result.push({ image: await videoCover(v), video: v });
    return result;
}
