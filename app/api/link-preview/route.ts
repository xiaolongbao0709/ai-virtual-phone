import { NextRequest, NextResponse } from "next/server";
import { isImageUrl, parseSharePage, platformOf } from "@/lib/social-link";

export const maxDuration = 60;
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const MAX_HTML = 3_000_000, MAX_IMAGE = 2_000_000;

/** 只访问白名单域名；每一次跳转都重新检查，避免被带去内网 */
async function safeFetch(start: string, allowed: (url: string) => boolean): Promise<Response> {
    let url = start;
    for (let hop = 0; hop < 6; hop++) {
        if (!allowed(url)) throw new Error("链接跳转到了不支持的网站");
        const res = await fetch(url, { redirect: "manual", headers: { "User-Agent": UA, "Accept-Language": "zh-CN" }, signal: AbortSignal.timeout(10_000), cache: "no-store" });
        const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
        if (!next) return res;
        url = new URL(next, url).href;
    }
    throw new Error("跳转次数过多");
}

async function readLimited(res: Response, max: number): Promise<Buffer> {
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = res.body?.getReader();
    while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > max) { await reader.cancel(); throw new Error("内容太大"); }
        chunks.push(value);
    }
    return Buffer.concat(chunks);
}

async function toDataUrl(url: string): Promise<string | null> {
    try {
        const res = await safeFetch(url, isImageUrl);
        const type = res.headers.get("content-type")?.split(";")[0] ?? "";
        if (!res.ok || !/^image\/(jpeg|png|webp|gif)$/.test(type)) return null;
        return `data:${type};base64,${(await readLimited(res, MAX_IMAGE)).toString("base64")}`;
    } catch { return null; }
}

export async function POST(req: NextRequest) {
    try {
        const { url } = await req.json();
        const platform = typeof url === "string" ? platformOf(url) : null;
        if (!platform) return NextResponse.json({ error: "只支持抖音、快手、小红书链接" }, { status: 400 });
        const res = await safeFetch(url, u => Boolean(platformOf(u)));
        if (!res.ok) throw new Error(`平台返回 ${res.status}`);
        const post = parseSharePage((await readLimited(res, MAX_HTML)).toString("utf8"));
        const images = (await Promise.all(post.images.map(toDataUrl))).filter(Boolean);
        // 只拿到站点名说明撞上了验证页
        if (!post.text && !images.length) throw new Error("没有读到帖子内容（可能被平台要求验证或帖子不可见）");
        return NextResponse.json({ ...post, platform, images });
    } catch (e) {
        return NextResponse.json({ error: e instanceof Error ? e.message : "读取失败" }, { status: 502 });
    }
}
