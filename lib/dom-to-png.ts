// 把页面上的一块 DOM 按当前实际样式导出成 PNG（含气泡尾巴等伪元素），不依赖第三方库
// 做法：逐元素内联计算样式 → SVG foreignObject → canvas

const BLANK = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

function toDataUrl(url: string, cache: Map<string, Promise<string>>): Promise<string> {
    if (url.startsWith("data:")) return Promise.resolve(url);
    let hit = cache.get(url);
    if (!hit) {
        hit = (async () => {
            let res = await fetch(url).catch(() => null);
            // 跨域图片走站内代理，和保存图片功能一致
            if (!res?.ok && /^https?:\/\//.test(url)) {
                res = await fetch("/api/tool-proxy", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ url, method: "GET" }),
                }).catch(() => null);
            }
            if (!res?.ok) return BLANK;
            const blob = await res.blob();
            return new Promise<string>(resolve => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result));
                reader.onerror = () => resolve(BLANK);
                reader.readAsDataURL(blob);
            });
        })();
        cache.set(url, hit);
    }
    return hit;
}

async function cssText(style: CSSStyleDeclaration, cache: Map<string, Promise<string>>): Promise<string> {
    let out = "";
    for (let i = 0; i < style.length; i += 1) {
        const prop = style[i];
        if (prop.startsWith("--") || prop.startsWith("transition") || prop.startsWith("animation")) continue;
        let value = style.getPropertyValue(prop);
        if (value.includes("url(")) {
            for (const [all, , url] of [...value.matchAll(/url\((["']?)(.*?)\1\)/g)]) {
                if (!url.startsWith("#")) value = value.replace(all, `url("${await toDataUrl(url, cache)}")`);
            }
        }
        out += `${prop}:${value};`;
    }
    return out;
}

/** node 必须已经在文档里（样式是现场量出来的） */
export async function domToPng(node: HTMLElement): Promise<Blob> {
    const doc = node.ownerDocument;
    const view = doc.defaultView || window;
    await doc.fonts?.ready;
    const cache = new Map<string, Promise<string>>();
    const { width, height } = node.getBoundingClientRect();
    const clone = node.cloneNode(true) as HTMLElement;
    const sources = [node, ...node.querySelectorAll<HTMLElement>("*")];
    const copies = [clone, ...clone.querySelectorAll<HTMLElement>("*")];
    let pseudoRules = "";

    for (let i = 0; i < sources.length; i += 1) {
        const source = sources[i];
        let copy = copies[i];
        const css = await cssText(view.getComputedStyle(source), cache);
        if (/^(iframe|video|canvas|audio)$/i.test(source.localName)) {
            // 这些内容拍不进图里，留一个同样大小的空位
            const box = doc.createElement("div");
            copy.replaceWith(box);
            copy = box;
        }
        if (copy.localName === "img") {
            const image = copy as HTMLImageElement;
            const src = (source as HTMLImageElement).currentSrc || (source as HTMLImageElement).src;
            image.removeAttribute("srcset");
            image.removeAttribute("loading");
            image.src = src ? await toDataUrl(src, cache) : BLANK;
        }
        copy.removeAttribute("class");
        copy.setAttribute("style", css);
        // 输入框占位文字的颜色和字重也是伪元素，单独带上
        if (source.hasAttribute("placeholder")) {
            copy.setAttribute("data-png", String(i));
            pseudoRules += `[data-png="${i}"]::placeholder{${await cssText(view.getComputedStyle(source, "::placeholder"), cache)}}`;
        }
        for (const pseudo of ["::before", "::after"]) {
            const style = view.getComputedStyle(source, pseudo);
            const content = style.getPropertyValue("content");
            if (!content || content === "none" || content === "normal") continue;
            copy.setAttribute("data-png", String(i));
            pseudoRules += `[data-png="${i}"]${pseudo}{content:${content};${await cssText(style, cache)}}`;
        }
    }

    // 离屏定位用的样式不能带进图里
    clone.style.position = "static";
    clone.style.margin = "0";

    const styleEl = document.createElement("style");
    styleEl.textContent = pseudoRules;
    clone.prepend(styleEl);
    const xhtml = new XMLSerializer().serializeToString(clone);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">`
        + `<foreignObject x="0" y="0" width="100%" height="100%">${xhtml}</foreignObject></svg>`;

    const img = new Image();
    await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("截图渲染失败"));
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    });

    // 手机浏览器画布有面积上限，长截图自动降一点清晰度
    const scale = Math.min(3, Math.sqrt(12_000_000 / (width * height)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("当前浏览器不支持生成图片");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    // Safari 第一次绘制时内嵌图片可能还没解码完，稍等再画一遍
    await new Promise(resolve => setTimeout(resolve, 250));
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve, reject) =>
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("生成图片失败")), "image/png"));
}
