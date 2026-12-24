import { NextRequest, NextResponse } from "next/server";
import { DY, cookieOpts } from "../../../../lib/douyin";

export async function GET(req: NextRequest) {
  const state = crypto.randomUUID();
  const url = new URL(DY.authorize);
  url.search = new URLSearchParams({
    client_key: process.env.DOUYIN_CLIENT_KEY!,
    response_type: "code",
    scope: DY.scope,
    redirect_uri: new URL("/api/douyin/callback", req.url).href,
    state,
  }).toString();
  const res = NextResponse.redirect(url);
  res.cookies.set("dy_state", state, { ...cookieOpts, maxAge: 600 });
  return res;
}
