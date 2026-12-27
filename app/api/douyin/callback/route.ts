import { NextRequest, NextResponse } from "next/server";
import { exchangeCode, resultPage, setSession } from "../../../../lib/douyin";

async function finish(req: NextRequest, q: URLSearchParams) {
  const code = q.get("code");
  const state = q.get("state");
  if (!code || !state) throw new Error("地址里没有授权码，请重新登录");
  if (state !== req.cookies.get("dy_state")?.value)
    throw new Error("校验没通过。如果是在别的浏览器里授权的，请复制本页完整地址，回到应用里粘贴完成登录；超过 10 分钟请重新开始");
  return exchangeCode(req, code);
}

export async function GET(req: NextRequest) {
  try {
    const tokens = await finish(req, req.nextUrl.searchParams);
    const page = resultPage("抖音登录成功", "可以回到应用了");
    const res = new NextResponse(page.body, page);
    setSession(req, res.cookies, tokens);
    res.cookies.delete("dy_state");
    return res;
  } catch (err) {
    return resultPage("抖音登录没有完成", err instanceof Error ? err.message : "请重新登录", 400);
  }
}

/** 粘贴回调地址完成登录 */
export async function POST(req: NextRequest) {
  if (req.headers.get("sec-fetch-site") === "cross-site")
    return NextResponse.json({ error: "来源不合法" }, { status: 403 });
  try {
    const { url } = await req.json();
    const tokens = await finish(req, new URL(String(url).trim()).searchParams);
    const res = NextResponse.json({ ok: true });
    setSession(req, res.cookies, tokens);
    res.cookies.delete("dy_state");
    return res;
  } catch (err) {
    const message = err instanceof TypeError || err instanceof SyntaxError ? "请粘贴完整的回调地址" : err instanceof Error ? err.message : "登录失败";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
