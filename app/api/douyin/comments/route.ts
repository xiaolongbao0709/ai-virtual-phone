import { NextRequest, NextResponse } from "next/server";
import { CONFIG_COOKIE, getSession, readConfig, resolveDouyin, setSession, urlProblem } from "../../../../lib/douyin";

async function call(req: NextRequest, base: string, query: Record<string, string>, body?: object) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ error: "请先登录抖音" }, { status: 401 });
  const { token, openId, renewed } = session;
  const problem = urlProblem(base);
  if (problem) return NextResponse.json({ error: `接口地址：${problem}` }, { status: 400 });
  const url = new URL(base);
  url.search = new URLSearchParams({ open_id: openId, ...query }).toString();
  try {
    const r = await fetch(url, {
      method: body ? "POST" : "GET",
      headers: { "access-token": token, "content-type": "application/json" },
      body: body && JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    const res = NextResponse.json(await r.json(), { status: r.status });
    // 续期拿到的新 access_token 写回去
    if (renewed) setSession(req, res.cookies, renewed, true);
    return res;
  } catch {
    return NextResponse.json({ error: "接口地址没有返回有效数据，请检查地址" }, { status: 502 });
  }
}

const settings = (req: NextRequest) => resolveDouyin(readConfig(req.cookies.get(CONFIG_COOKIE)?.value));

// 读取自己作品下的评论
export async function GET(req: NextRequest) {
  if (req.nextUrl.searchParams.get("type") === "videos") return call(req, settings(req).videos, { cursor: "0", count: "10" });
  const itemId = req.nextUrl.searchParams.get("item_id") ?? "";
  return call(req, settings(req).list, { item_id: itemId, cursor: "0", count: "20" });
}

// 发送回复（只在用户点确认后调用）
export async function POST(req: NextRequest) {
  if (req.headers.get("sec-fetch-site") === "cross-site")
    return NextResponse.json({ error: "来源不合法" }, { status: 403 });
  const { item_id, comment_id, content } = await req.json();
  if (!item_id || !comment_id || !content?.trim())
    return NextResponse.json({ error: "缺少参数" }, { status: 400 });
  return call(req, settings(req).reply, {}, { item_id, comment_id, content });
}
