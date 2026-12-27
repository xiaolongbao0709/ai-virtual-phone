import { NextRequest, NextResponse } from "next/server";
import { CONFIG_COOKIE, CONFIG_KEYS, DY, SESSION_COOKIES, URL_KEYS, cookieOptions, readConfig, setSession, urlProblem, type DouyinConfig } from "../../../../lib/douyin";

const YEAR = 60 * 60 * 24 * 365;

/** 读回已填的设置。密钥和 token 只告诉“有没有”，不回传原文 */
export async function GET(req: NextRequest) {
  const { clientSecret, ...config } = readConfig(req.cookies.get(CONFIG_COOKIE)?.value);
  return NextResponse.json({
    config,
    hasSecret: Boolean(clientSecret),
    loggedIn: Boolean(req.cookies.get("dy_openid") && (req.cookies.get("dy_token") || req.cookies.get("dy_refresh"))),
    defaults: DY,
  });
}

export async function POST(req: NextRequest) {
  if (req.headers.get("sec-fetch-site") === "cross-site")
    return NextResponse.json({ error: "来源不合法" }, { status: 403 });
  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "缺少参数" }, { status: 400 });
  const old = readConfig(req.cookies.get(CONFIG_COOKIE)?.value);
  const next: DouyinConfig = {};
  for (const key of CONFIG_KEYS) {
    const value = typeof body[key] === "string" ? body[key].trim() : "";
    if (value) next[key] = value;
  }
  // 密钥框留空表示沿用之前填的
  if (!next.clientSecret && old.clientSecret && !body.clearSecret) next.clientSecret = old.clientSecret;
  for (const key of [...URL_KEYS, "redirectUri"] as const) {
    const problem = next[key] && urlProblem(next[key]!);
    if (problem) return NextResponse.json({ error: `${key}：${problem}` }, { status: 400 });
  }
  const res = NextResponse.json({ ok: true });
  const opts = { ...cookieOptions(req), maxAge: YEAR };
  const json = JSON.stringify(next);
  if (encodeURIComponent(json).length > 3800) return NextResponse.json({ error: "填写内容太长，浏览器存不下" }, { status: 400 });
  res.cookies.set(CONFIG_COOKIE, json, opts);
  // 可选：直接填 token，跳过网页授权
  const token = typeof body.accessToken === "string" ? body.accessToken.trim() : "";
  const openId = typeof body.openId === "string" ? body.openId.trim() : "";
  if (token || openId) {
    if (!token || !openId) return NextResponse.json({ error: "access_token 和 open_id 要一起填" }, { status: 400 });
    setSession(req, res.cookies, { access_token: token, open_id: openId });
  }
  return res;
}

/** 退出登录（保留接入设置） */
export async function DELETE(req: NextRequest) {
  if (req.headers.get("sec-fetch-site") === "cross-site")
    return NextResponse.json({ error: "来源不合法" }, { status: 403 });
  const res = NextResponse.json({ ok: true });
  SESSION_COOKIES.forEach(name => res.cookies.delete(name));
  return res;
}
