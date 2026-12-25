import { NextRequest, NextResponse } from "next/server";
import { CONFIG_COOKIE, cookieOptions, readConfig, resolveDouyin, urlProblem } from "../../../../lib/douyin";

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const state = q.get("state");
  if (!q.get("code") || !state || state !== req.cookies.get("dy_state")?.value)
    return fail("授权校验失败。请确认回调地址和你打开本应用的域名一致，再重新登录", 400);
  const dy = resolveDouyin(readConfig(req.cookies.get(CONFIG_COOKIE)?.value));
  const problem = urlProblem(dy.token);
  if (problem) return fail(`换取 token 地址：${problem}`, 400);
  let data;
  try {
    const r = await fetch(dy.token, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_key: dy.clientKey,
        client_secret: dy.clientSecret,
        code: q.get("code")!,
        grant_type: "authorization_code",
      }),
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    ({ data } = await r.json());
  } catch {
    return fail("换取 token 地址没有返回有效数据，请检查地址", 502);
  }
  if (!data?.access_token) return fail(`登录失败：${data?.description || "接口没有返回 access_token"}`, 502);
  const res = NextResponse.redirect(new URL("/", req.url));
  const opts = { ...cookieOptions(req), maxAge: data.expires_in };
  res.cookies.set("dy_token", data.access_token, opts);
  res.cookies.set("dy_openid", data.open_id, opts);
  res.cookies.delete("dy_state");
  return res;
}
