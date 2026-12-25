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
