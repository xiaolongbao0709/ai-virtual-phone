import { NextRequest, NextResponse } from "next/server";
import { CONFIG_COOKIE, cookieOptions, readConfig, resolveDouyin, resultPage, urlProblem } from "../../../../lib/douyin";

/** 默认跳去抖音授权页；?format=json 只返回链接，给“复制授权链接”用 */
export async function GET(req: NextRequest) {
  const json = req.nextUrl.searchParams.get("format") === "json";
  const fail = (error: string) => json ? NextResponse.json({ error }, { status: 400 }) : resultPage("无法登录抖音", error, 400);
  const dy = resolveDouyin(readConfig(req.cookies.get(CONFIG_COOKIE)?.value));
  if (!dy.clientKey || !dy.clientSecret) return fail("缺少 Client Key 或 Client Secret，请先在抖音接入设置里填写");
  const problem = urlProblem(dy.authorize);
  if (problem) return fail(`授权地址：${problem}`);
  const state = crypto.randomUUID();
  const url = new URL(dy.authorize);
  url.search = new URLSearchParams({
    client_key: dy.clientKey,
    response_type: "code",
    scope: dy.scope,
    redirect_uri: dy.redirectUri || new URL("/api/douyin/callback", req.url).href,
    state,
  }).toString();
  const res = json ? NextResponse.json({ url: url.href }) : NextResponse.redirect(url);
  res.cookies.set("dy_state", state, { ...cookieOptions(req), maxAge: 600 });
  return res;
}
