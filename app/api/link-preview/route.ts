import { NextRequest, NextResponse } from "next/server";
import { isMediaUrl, isProfileUrl, parseProfilePage, parseSharePage, platformOf } from "@/lib/social-link";

export const maxDuration = 60;
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const MAX_HTML = 3_000_000, MAX_MEDIA = 40_000_000;

/** 只访问白名单域名；每一次跳转都重新检查，避免被带去内网 */
async function safeFetch(start: string, allowed: (url: string) => boolean, timeout = 10_000, seen?: (url: string) => void): Promise<Response> {
    let url = start;
    for (let hop = 0; hop < 6; hop++) {
        if (!allowed(url)) throw new Error("链接跳转到了不支持的网站");
        const res = await fetch(url, { redirect: "manual", headers: { "User-Agent": UA, "Accept-Language": "zh-CN" }, signal: AbortSignal.timeout(timeout), cache: "no-store" });
        const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
        if (!next) { seen?.(url); return res; }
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

/** 代理帖子里的图片和视频：浏览器直连会被跨域和防盗链挡住。流式转发，超过上限就掐断 */
export async function GET(req: NextRequest) {
    const media = req.nextUrl.searchParams.get("media") ?? "";
    if (!isMediaUrl(media)) return NextResponse.json({ error: "不支持的地址" }, { status: 400 });
    try {
        const res = await safeFetch(media, isMediaUrl, 50_000);
        const type = res.headers.get("content-type")?.split(";")[0] ?? "";
        if (!res.ok || !res.body || !/^(image\/(jpeg|png|webp|gif)|video\/[\w.+-]+|application\/octet-stream)$/.test(type)) throw new Error("读取媒体失败");
        if (Number(res.headers.get("content-length") ?? 0) > MAX_MEDIA) throw new Error("文件太大");
        let size = 0;
        const limited = res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, controller) {
                size += chunk.length;
                if (size > MAX_MEDIA) controller.error(new Error("文件太大"));
                else controller.enqueue(chunk);
            },
        }));
        return new Response(limited, { headers: { "Content-Type": type, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=600" } });
    } catch (e) {
        return NextResponse.json({ error: e instanceof Error ? e.message : "读取失败" }, { status: 502 });
    }
}

export async function POST(req: NextRequest) {
    try {
        const { url } = await req.json();
        const platform = typeof url === "string" ? platformOf(url) : null;
        if (!platform) return NextResponse.json({ error: "只支持抖音、快手、小红书链接" }, { status: 400 });
        let finalUrl = url;
        const res = await safeFetch(url, u => Boolean(platformOf(u)), 10_000, u => { finalUrl = u; });
        if (!res.ok) throw new Error(`平台返回 ${res.status}`);
        const html = (await readLimited(res, MAX_HTML)).toString("utf8");
        if (isProfileUrl(finalUrl)) {
            const profile = parseProfilePage(html);
            if (!profile) return NextResponse.json({ error: "没有读到主页内容", profilePage: finalUrl }, { status: 502 });
            return NextResponse.json({ profile, platform });
        }
        const post = parseSharePage(html);
        // 只拿到站点名说明撞上了验证页
        if (!post.text && !post.images.length && !post.video) throw new Error("没有读到帖子内容（可能被平台要求验证或帖子不可见）");
        return NextResponse.json({ ...post, platform });
    } catch (e) {
        return NextResponse.json({ error: e instanceof Error ? e.message : "读取失败" }, { status: 502 });
    }
}
