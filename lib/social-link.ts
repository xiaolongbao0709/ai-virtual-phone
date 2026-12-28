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
const VIDEO_HOSTS = ["douyin.com", "iesdouyin.com", "snssdk.com", "douyinvod.com", "zjcdn.com", "bytecdn.cn", "ixigua.com", "xhscdn.com", "kwaicdn.com", "yximgs.com", "kwimgs.com"];
export const isMediaUrl = (raw: string) => { const u = parse(raw); return Boolean(u && (isImageUrl(raw) || VIDEO_HOSTS.some(d => under(u.hostname, d)))); };
/** 分享文字里常混着口令和表情，只取第一个认得的链接 */
export const extractSocialUrl = (text: string) => (text.match(/https?:\/\/[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+/g) ?? []).find(u => platformOf(u)) ?? null;

/** 是不是个人主页（用跳转后的最终地址判断） */
export const isProfileUrl = (raw: string) => {
    const u = parse(raw);
    return Boolean(u && platformOf(raw) && /\/(user\/profile|share\/user|user|profile|fw\/user)\/[^/]+\/?$/.test(u.pathname));
};

export type SharedProfile = { name: string; bio: string; account: string; location: string; stats: string[]; posts: string[] };

export type SharedPost = { title: string; text: string; author: string; images: string[]; video: string };

const unescape = (s: string) => s.replace(/\\u002F/gi, "/").replace(/&quot;/g, "\"").replace(/&#x2F;/gi, "/").replace(/&amp;/g, "&").replace(/\\u0026/gi, "&");
const jsonString = (s: string) => { try { return JSON.parse(`"${s}"`) as string; } catch { return s; } };

type Obj = Record<string, any>;

/** 从 start 处的 { 开始，按括号配对截出一段 JSON */
function cutObject(s: string, start: number): string {
    let depth = 0, inString = false;
    for (let i = start; i < s.length; i++) {
        const c = s[i];
        if (inString) { if (c === "\\") i++; else if (c === "\"") inString = false; }
        else if (c === "\"") inString = true;
        else if (c === "{") depth++;
        else if (c === "}" && --depth === 0) return s.slice(start, i + 1);
    }
    return "";
}

/** 在页面内嵌数据里找“帖子本体”：同时带正文字段和媒体字段的第一个对象 */
function findPost(node: unknown, depth = 0): Obj | null {
    if (!node || typeof node !== "object" || depth > 12) return null;
    const o = node as Obj;
    if (("desc" in o || "caption" in o) && ["video", "images", "imageList", "mainMvUrls", "coverUrls"].some(k => o[k])) return o;
    for (const child of Object.values(o)) {
        const hit = findPost(child, depth + 1);
        if (hit) return hit;
    }
    return null;
}

const https = (u: unknown) => typeof u === "string" ? u.replace(/^http:/, "https:") : "";
const firstAllowed = (list: unknown[], allowed: (u: string) => boolean) => list.map(https).find(allowed) ?? "";
const urlsOf = (v: any): unknown[] => !v ? [] : [v.urlDefault, v.url, ...(v.url_list ?? v.urlList ?? [])];

function fromState(html: string): Partial<SharedPost> | null {
    for (const m of html.matchAll(/window\.(?:_ROUTER_DATA|__INITIAL_STATE__|INIT_STATE|__APOLLO_STATE__)\s*=\s*(?=\{)/g)) {
        try {
            const json = cutObject(html, m.index! + m[0].length).replace(/([:\[,])\s*undefined(?=\s*[,}\]])/g, "$1null");
            const post = findPost(JSON.parse(json));
            if (!post) continue;
            const atlas = post.ext_params?.atlas;
            const isVideo = post.type === "video";
            const pictures: unknown[][] = atlas?.list?.length
                ? atlas.list.map((path: string) => [`https://${atlas.cdn?.[0]}${path}`])
                : (post.images ?? post.imageList ?? []).map(urlsOf);
            const covers = pictures.length ? pictures : [[...urlsOf(post.video?.cover), ...(post.coverUrls ?? []).flatMap(urlsOf)]];
            const stream = post.video?.media?.stream;
            const videos = [
                ...[...(stream?.h264 ?? []), ...(stream?.h265 ?? [])].map((v: Obj) => v.masterUrl),
                ...urlsOf(post.video?.play_addr),
                ...(post.mainMvUrls ?? []).flatMap(urlsOf),
            ];
            return {
                title: String(post.title ?? ""),
                text: String(post.desc || post.caption || ""),
                author: String(post.author?.nickname ?? post.user?.nickname ?? post.user?.nickName ?? post.userName ?? ""),
                images: covers.map(list => firstAllowed(list, isImageUrl)).filter(Boolean),
                // 图文帖自带的 play_addr 是配乐，不当视频
                video: pictures.length && !isVideo ? "" : firstAllowed(videos, isMediaUrl),
            };
        } catch { /* 结构不认识就退回下面的通用解析 */ }
    }
    return null;
}

export function parseSharePage(html: string): SharedPost {
    const meta = (name: string) => {
        const tag = html.match(new RegExp(`<meta[^>]*(?:property|name)=["']${name}["'][^>]*>`, "i"))?.[0];
        return unescape(tag?.match(/content=(["'])([\s\S]*?)\1/i)?.[2] ?? "").trim();
    };
    const field = (keys: string) => jsonString(html.match(new RegExp(`"(?:${keys})"\\s*:\\s*"((?:[^"\\\\]|\\\\.){2,4000})"`))?.[1] ?? "").trim();
    const found = [meta("og:image"), ...[...html.matchAll(/"(?:urlDefault|coverUrl|poster)"\s*:\s*"([^"]+)"|"(?:url_list|coverUrls|cover_url)"\s*:\s*\[\s*(?:\{[^{}]*?"url"\s*:\s*)?"([^"]+)"/g)].map(m => m[1] ?? m[2])];
    const images = [...new Set(found.map(u => unescape(u ?? "").replace(/^http:/, "https:")).filter(isImageUrl))].slice(0, 4);
    const state = fromState(html);
    const ogVideo = https(meta("og:video"));
    return {
        title: (state?.title || meta("og:title") || field("title") || unescape(html.match(/<title[^>]*>([^<]*)/i)?.[1] ?? "").trim()).slice(0, 200),
        text: (state?.text || field("desc|caption") || meta("og:description") || meta("description")).slice(0, 2000),
        author: (state?.author || field("nickname|nickName|userName")).slice(0, 60),
        images: state?.images?.length ? [...new Set(state.images)].slice(0, 50) : images,
        video: state?.video || (isMediaUrl(ogVideo) ? ogVideo : ""),
    };
}

/** 解析个人主页内嵌数据；认不出昵称就返回 null，交给通用网页读取 */
export function parseProfilePage(html: string): SharedProfile | null {
    for (const m of html.matchAll(/window\.(?:_ROUTER_DATA|__INITIAL_STATE__|INIT_STATE|__APOLLO_STATE__)\s*=\s*(?=\{)/g)) {
        let root: unknown;
        try { root = JSON.parse(cutObject(html, m.index! + m[0].length).replace(/([:\[,])\s*undefined(?=\s*[,}\]])/g, "$1null")); } catch { continue; }
        let user: Obj | null = null, counts: Obj[] = [];
        const posts = new Set<string>();
        const walk = (node: unknown, depth: number) => {
            if (!node || typeof node !== "object" || depth > 12) return;
            const o = node as Obj;
            // 作品列表里的作者信息不是主页主人，要带简介字段才算
            if (!user && (o.nickname || o.nickName || o.user_name || o.userName) && ["desc", "signature", "user_text", "redId", "kwaiId", "unique_id"].some(k => k in o)) user = o;
            if (Array.isArray(o.interactions)) counts = o.interactions;
            const post = o.noteCard?.displayTitle ?? (o.aweme_id ? o.desc : o.photoId ? o.caption : undefined);
            if (typeof post === "string" && post.trim()) posts.add(post.trim().slice(0, 80));
            Object.values(o).forEach(child => walk(child, depth + 1));
        };
        walk(root, 0);
        if (!user) continue;
        const u = user as Obj;
        const stats = counts.length ? counts.map(c => `${c.name} ${c.count}`)
            : ([["粉丝", u.follower_count ?? u.mplatform_followers_count ?? u.fan], ["关注", u.following_count ?? u.follow], ["获赞", u.total_favorited]] as const)
                .filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => `${k} ${v}`);
        return {
            name: String(u.nickname ?? u.nickName ?? u.user_name ?? u.userName).slice(0, 60),
            bio: String(u.desc || u.signature || u.user_text || "").slice(0, 500),
            account: String(u.redId || u.unique_id || u.kwaiId || ""),
            location: String(u.ipLocation || u.ip_location || u.cityName || ""),
            stats,
            posts: [...posts].slice(0, 12),
        };
    }
    return null;
}

/** 消息里第一个网页链接（直接指向图片、音视频、安装包的不算） */
export const extractPageUrl = (text: string) => extractSocialUrl(text)
    ?? (text.match(/https?:\/\/[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+/g) ?? [])
        .map(u => u.replace(/[.,;:!?)\]]+$/, ""))
        .find(u => parse(u) && !/\.(png|jpe?g|gif|webp|mp4|mov|mp3|wav|zip|apk)(\?|$)/i.test(u)) ?? null;
