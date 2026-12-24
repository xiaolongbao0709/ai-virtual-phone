import { NextRequest, NextResponse } from "next/server";
import { DY, cookieOpts } from "../../../../lib/douyin";

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const state = q.get("state");
  if (!q.get("code") || !state || state !== req.cookies.get("dy_state")?.value)
    return NextResponse.json({ error: "授权校验失败" }, { status: 400 });
  const r = await fetch(DY.token, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_key: process.env.DOUYIN_CLIENT_KEY!,
      client_secret: process.env.DOUYIN_CLIENT_SECRET!,
      code: q.get("code")!,
      grant_type: "authorization_code",
    }),
  });
  const { data } = await r.json();
  if (!data?.access_token) return NextResponse.json({ error: "登录失败" }, { status: 502 });
  const res = NextResponse.redirect(new URL("/", req.url));
  const opts = { ...cookieOpts, maxAge: data.expires_in };
  res.cookies.set("dy_token", data.access_token, opts);
  res.cookies.set("dy_openid", data.open_id, opts);
  res.cookies.delete("dy_state");
  return res;
}
