// 抖音开放平台接入。接口地址和 scope 以你应用在控制台获批的能力为准（网站应用与小程序不同）
export const DY = {
  authorize: "https://open.douyin.com/platform/oauth/connect",
  token: "https://open.douyin.com/oauth/access_token/",
  list: process.env.DOUYIN_COMMENT_LIST_URL ?? "https://open.douyin.com/item/comment/list/",
  reply: process.env.DOUYIN_COMMENT_REPLY_URL ?? "https://open.douyin.com/item/comment/reply/",
  videos: process.env.DOUYIN_VIDEO_LIST_URL ?? "https://open.douyin.com/api/douyin/v1/video/video_list/",
  scope: process.env.DOUYIN_SCOPE?.trim() || "item.comment,video.list.bind",
};
export const cookieOpts = { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/" };
