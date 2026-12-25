import { NextRequest, NextResponse } from "next/server";
import { CONFIG_COOKIE, cookieOptions, readConfig, resolveDouyin, urlProblem } from "../../../../lib/douyin";

export async function GET(req: NextRequest) {
  const dy = resolveDouyin(readConfig(req.cookies.get(CONFIG_COOKIE)?.value));
  if (!dy.clientKey || !dy.clientSecret)
    return NextResponse.json({ error: "缺少 Client Key 或 Client Secret，请在“抖音评论 → 接入设置”里填写" }, { status: 400 });
  const problem = urlProblem(dy.authorize);
  if (problem) return NextResponse.json({ error: `授权地址：${problem}` }, { status: 400 });
  const state = crypto.randomUUID();
  const url = new URL(dy.authorize);
  url.search = new URLSearchParams({
    client_key: dy.clientKey,
    response_type: "code",
    scope: dy.scope,
    redirect_uri: dy.redirectUri || new URL("/api/douyin/callback", req.url).href,
    state,
  }).toString();
  const res = NextResponse.redirect(url);
  res.cookies.set("dy_state", state, { ...cookieOptions(req), maxAge: 600 });
  return res;
}
