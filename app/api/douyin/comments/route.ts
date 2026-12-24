import { NextRequest, NextResponse } from "next/server";
import { DY } from "../../../../lib/douyin";

async function call(req: NextRequest, base: string, query: Record<string, string>, body?: object) {
  const token = req.cookies.get("dy_token")?.value;
  const openId = req.cookies.get("dy_openid")?.value;
  if (!token || !openId) return NextResponse.json({ error: "请先登录抖音" }, { status: 401 });
  const url = new URL(base);
  url.search = new URLSearchParams({ open_id: openId, ...query }).toString();
  const r = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: { "access-token": token, "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  return NextResponse.json(await r.json(), { status: r.status });
}

// 读取自己作品下的评论
export async function GET(req: NextRequest) {
  if (req.nextUrl.searchParams.get("type") === "videos") return call(req, DY.videos, { cursor: "0", count: "10" });
  const itemId = req.nextUrl.searchParams.get("item_id") ?? "";
  return call(req, DY.list, { item_id: itemId, cursor: "0", count: "20" });
}

// 发送回复（只在用户点确认后调用）
export async function POST(req: NextRequest) {
  if (req.headers.get("sec-fetch-site") === "cross-site")
    return NextResponse.json({ error: "来源不合法" }, { status: 403 });
  const { item_id, comment_id, content } = await req.json();
  if (!item_id || !comment_id || !content?.trim())
    return NextResponse.json({ error: "缺少参数" }, { status: 400 });
  return call(req, DY.reply, {}, { item_id, comment_id, content });
}
