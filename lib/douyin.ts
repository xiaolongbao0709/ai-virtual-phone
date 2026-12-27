// 抖音开放平台接入。接口地址和 scope 以你应用在控制台获批的能力为准（网站应用与小程序不同）
// 每一项都可以在“聊天工具箱 → 抖音评论 → 接入设置”里自己填；留空才用默认值 / 环境变量。
export const DY = {
  authorize: "https://open.douyin.com/platform/oauth/connect",
  token: "https://open.douyin.com/oauth/access_token/",
  list: process.env.DOUYIN_COMMENT_LIST_URL || "https://open.douyin.com/item/comment/list/",
  reply: process.env.DOUYIN_COMMENT_REPLY_URL || "https://open.douyin.com/item/comment/reply/",
  videos: process.env.DOUYIN_VIDEO_LIST_URL || "https://open.douyin.com/api/douyin/v1/video/video_list/",
  scope: process.env.DOUYIN_SCOPE?.trim() || "item.comment,video.list.bind",
};
export const URL_KEYS = ["authorize", "token", "list", "reply", "videos"] as const;
export const CONFIG_KEYS = [...URL_KEYS, "redirectUri", "clientKey", "clientSecret", "scope"] as const;
export type DouyinConfig = Partial<Record<(typeof CONFIG_KEYS)[number], string>>;
export const CONFIG_COOKIE = "dy_cfg";

/** 按请求协议决定 secure，否则局域网 http 访问时 cookie 写不进去 */
export function cookieOptions(req: { headers: Headers; url: string }) {
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0] || new URL(req.url).protocol.replace(":", "");
  return { httpOnly: true, secure: proto === "https", sameSite: "lax" as const, path: "/" };
}

/** 服务端要替用户访问这些地址：只放行 https 公网域名 */
export function urlProblem(raw: string): string | null {
  let url: URL;
  try { url = new URL(raw); } catch { return "地址格式不对"; }
  if (url.protocol !== "https:") return "地址必须以 https:// 开头";
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const blocked = host.startsWith("[") || !host.includes(".")
    || /\.(localhost|local|internal)$/.test(host)
    || /^(0|10|127)\.|^169\.254\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host);
  return blocked ? "不能填本机或内网地址" : null;
}

export function readConfig(raw: string | undefined): DouyinConfig {
  try {
    const data = JSON.parse(raw || "{}");
    return Object.fromEntries(CONFIG_KEYS.filter(k => typeof data[k] === "string" && data[k]).map(k => [k, data[k]]));
  } catch { return {}; }
}

/** 合并自填配置和默认值。换 token 地址被改过时，绝不把环境变量里的密钥发给它 */
export function resolveDouyin(cfg: DouyinConfig) {
  const useEnvKeys = !cfg.token && !cfg.clientKey && !cfg.clientSecret;
  return {
    authorize: cfg.authorize || DY.authorize,
    token: cfg.token || DY.token,
    list: cfg.list || DY.list,
    reply: cfg.reply || DY.reply,
    videos: cfg.videos || DY.videos,
    scope: cfg.scope || DY.scope,
    redirectUri: cfg.redirectUri || "",
    clientKey: cfg.clientKey || (cfg.clientSecret ? "" : process.env.DOUYIN_CLIENT_KEY || ""),
    clientSecret: cfg.clientSecret || (useEnvKeys ? process.env.DOUYIN_CLIENT_SECRET || "" : ""),
  };
}

// ---- 登录会话：三个 httpOnly cookie，access_token 过期后用 refresh_token 续 ----
type Cookies = { get(name: string): { value: string } | undefined };
type ResCookies = { set(name: string, value: string, options: object): unknown; delete(name: string): unknown };
type Req = { headers: Headers; url: string; cookies: Cookies };
export type DouyinTokens = { access_token: string; open_id: string; expires_in?: number; refresh_token?: string; refresh_expires_in?: number };

const DAY = 60 * 60 * 24;
export const SESSION_COOKIES = ["dy_token", "dy_openid", "dy_refresh"] as const;

export function setSession(req: Req, cookies: ResCookies, t: DouyinTokens, renewing = false) {
  const opts = cookieOptions(req);
  const long = t.refresh_expires_in || (t.refresh_token ? 30 * DAY : t.expires_in || 15 * DAY);
  cookies.set("dy_token", t.access_token, { ...opts, maxAge: t.expires_in || 15 * DAY });
  if (renewing) return;
  cookies.set("dy_openid", t.open_id, { ...opts, maxAge: long });
  if (t.refresh_token) cookies.set("dy_refresh", t.refresh_token, { ...opts, maxAge: long });
  else cookies.delete("dy_refresh");
}

/** 调抖音的 token 接口；失败时抛出带原因的错误 */
async function tokenRequest(url: string, body: Record<string, string>): Promise<DouyinTokens> {
  const problem = urlProblem(url);
  if (problem) throw new Error(`换取 token 地址：${problem}`);
  let data;
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body),
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    ({ data } = await r.json());
  } catch {
    throw new Error("换取 token 地址没有返回有效数据，请检查地址");
  }
  if (!data?.access_token) throw new Error(data?.description || "接口没有返回 access_token");
  return data;
}

export function exchangeCode(req: Req, code: string) {
  const dy = resolveDouyin(readConfig(req.cookies.get(CONFIG_COOKIE)?.value));
  return tokenRequest(dy.token, { client_key: dy.clientKey, client_secret: dy.clientSecret, code, grant_type: "authorization_code" });
}

/** 取当前登录状态；access_token 过期就自动续，续到的新 token 放在 renewed 里，调用方要写回 cookie */
export async function getSession(req: Req): Promise<{ token: string; openId: string; renewed?: DouyinTokens } | null> {
  const token = req.cookies.get("dy_token")?.value;
  const openId = req.cookies.get("dy_openid")?.value;
  if (token && openId) return { token, openId };
  const refresh = req.cookies.get("dy_refresh")?.value;
  if (!refresh) return null;
  const dy = resolveDouyin(readConfig(req.cookies.get(CONFIG_COOKIE)?.value));
  const url = dy.token.replace(/access_token(\/?)$/, "refresh_token$1");
  if (url === dy.token) return null;
  try {
    const data = await tokenRequest(url, { client_key: dy.clientKey, grant_type: "refresh_token", refresh_token: refresh });
    // 续期不会延长 refresh_token 本身的有效期，所以不重写它
    return { token: data.access_token, openId: data.open_id || openId || "", renewed: data };
  } catch {
    return null;
  }
}

/** 授权后回到浏览器看到的结果页（直接打开接口时不再显示一串 JSON） */
export function resultPage(title: string, detail: string, status = 200) {
  const esc = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
  return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>:root{color-scheme:light dark}body{font:15px/1.7 system-ui,sans-serif;max-width:22em;margin:0 auto;padding:20vh 24px;text-align:center;overflow-wrap:anywhere}a{display:inline-block;margin-top:16px;padding:8px 28px;border:1px solid;border-radius:99px;color:inherit;text-decoration:none}</style>
<h3>${esc(title)}</h3><p>${esc(detail)}</p><a href="/">返回应用</a></html>`, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
