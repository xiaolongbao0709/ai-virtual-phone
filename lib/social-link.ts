// lib/social-link.ts
// 抖音 / 快手 / 小红书链接：识别与网页解析（纯函数，服务端和客户端共用）。

const PAGE_HOSTS: [string, string][] = [["douyin.com", "抖音"], ["iesdouyin.com", "抖音"], ["kuaishou.com", "快手"], ["chenzhongtech.com", "快手"], ["gifshow.com", "快手"], ["xiaohongshu.com", "小红书"], ["xhslink.com", "小红书"]];
const IMAGE_HOSTS = ["douyinpic.com", "byteimg.com", "xhscdn.com", "kwimgs.com", "yximgs.com", "kwaicdn.com"];

const parse = (raw: string) => {
    try {
        const u = new URL(raw);
        return (u.protocol === "https:" || u.protocol === "http:") && !u.port && !u.username ? u : null;
    } catch { return null; }
};
const under = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

export const platformOf = (raw: string) => { const u = parse(raw); return u ? PAGE_HOSTS.find(([d]) => under(u.hostname, d))?.[1] ?? null : null; };
export const isImageUrl = (raw: string) => { const u = parse(raw); return Boolean(u && IMAGE_HOSTS.some(d => under(u.hostname, d))); };
/** 分享文字里常混着口令和表情，只取第一个认得的链接 */
export const extractSocialUrl = (text: string) => (text.match(/https?:\/\/[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+/g) ?? []).find(u => platformOf(u)) ?? null;

export type SharedPost = { title: string; text: string; author: string; images: string[] };

const unescape = (s: string) => s.replace(/\\u002F/gi, "/").replace(/&quot;/g, "\"").replace(/&#x2F;/gi, "/").replace(/&amp;/g, "&").replace(/\\u0026/gi, "&");
const jsonString = (s: string) => { try { return JSON.parse(`"${s}"`) as string; } catch { return s; } };

export function parseSharePage(html: string): SharedPost {
    const meta = (name: string) => {
        const tag = html.match(new RegExp(`<meta[^>]*(?:property|name)=["']${name}["'][^>]*>`, "i"))?.[0];
        return unescape(tag?.match(/content=(["'])([\s\S]*?)\1/i)?.[2] ?? "").trim();
    };
    const field = (keys: string) => jsonString(html.match(new RegExp(`"(?:${keys})"\\s*:\\s*"((?:[^"\\\\]|\\\\.){2,4000})"`))?.[1] ?? "").trim();
    const found = [meta("og:image"), ...[...html.matchAll(/"(?:urlDefault|coverUrl|poster)"\s*:\s*"([^"]+)"|"(?:url_list|coverUrls|cover_url)"\s*:\s*\[\s*(?:\{[^{}]*?"url"\s*:\s*)?"([^"]+)"/g)].map(m => m[1] ?? m[2])];
    const images = [...new Set(found.map(u => unescape(u ?? "").replace(/^http:/, "https:")).filter(isImageUrl))].slice(0, 4);
    return {
        title: (meta("og:title") || field("title") || unescape(html.match(/<title[^>]*>([^<]*)/i)?.[1] ?? "").trim()).slice(0, 200),
        text: (field("desc|caption") || meta("og:description") || meta("description")).slice(0, 2000),
        author: field("nickname|nickName|userName").slice(0, 60),
        images,
    };
}
