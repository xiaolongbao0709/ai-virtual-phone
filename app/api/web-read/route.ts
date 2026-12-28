import { NextRequest, NextResponse } from "next/server";
import { lookup } from "node:dns";
import { isIP } from "node:net";
import { Agent, ProxyAgent, fetch, type Dispatcher } from "undici";
import { isPublicAddress } from "@/lib/public-address";
import { htmlToText } from "@/lib/html-text";

export const maxDuration = 30;
export const runtime = "nodejs";
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const MAX = 3_000_000;

const proxyUrl = process.env.HTTPS_PROXY || process.env.https_proxy;
// 连接时再校验解析出的 IP，防止域名指向内网
const dispatcher: Dispatcher = proxyUrl ? new ProxyAgent(proxyUrl) : new Agent({
    connect: {
        lookup(hostname, options, callback) {
            lookup(hostname, { ...options, all: true }, (err, list) => {
                if (err) return callback(err, "", 4);
                if (!list.length || list.some(a => !isPublicAddress(a.address))) return callback(new Error("不允许访问内网地址"), "", 4);
                if (options.all) (callback as unknown as (e: null, l: typeof list) => void)(null, list);
                else callback(null, list[0].address, list[0].family);
            });
        },
    },
});

function check(raw: string): URL {
    const url = new URL(raw);
    const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error("只支持普通的 http/https 链接");
    if (isIP(host) ? !isPublicAddress(host) : !host.includes(".") || /\.(local|internal|localhost)$/.test(host)) throw new Error("不允许访问内网地址");
    return url;
}

export async function POST(req: NextRequest) {
    try {
        const body = await req.json();
        let url = check(String(body.url));
        const signal = AbortSignal.timeout(15_000);
        for (let hop = 0; hop < 6; hop++) {
            const res = await fetch(url, { dispatcher, redirect: "manual", signal, headers: { "User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9" } });
            const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
            if (next) { await res.body?.cancel(); url = check(new URL(next, url).href); continue; }
            if (!res.ok) throw new Error(`网页返回 ${res.status}`);
            const type = res.headers.get("content-type") ?? "";
            if (!/text\/|json|xml/i.test(type)) throw new Error("这个链接不是网页");
            const chunks: Uint8Array[] = [];
            let size = 0;
            for await (const chunk of res.body ?? []) {
                const bytes = chunk as Uint8Array;
                chunks.push(bytes);
                if ((size += bytes.length) > MAX) break;
            }
            const buffer = Buffer.concat(chunks);
            const charset = type.match(/charset=([\w-]+)/i)?.[1] ?? buffer.subarray(0, 2000).toString("latin1").match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? "utf-8";
            let html: string;
            try { html = new TextDecoder(charset).decode(buffer); } catch { html = buffer.toString("utf8"); }
            return NextResponse.json(htmlToText(html));
        }
        throw new Error("跳转次数过多");
    } catch (e) {
        return NextResponse.json({ error: e instanceof Error ? e.message : "读取失败" }, { status: 502 });
    }
}
