// lib/twitter-types.ts
// 内置 App「Twitter」的数据类型。所有行都带 worldId，不同世界的数据互不可见。

export type TwAccountKind = "user" | "char" | "couple" | "npc";

export type TwWorld = {
    id: string;
    name: string;
    characterId: string;
    userAccountId: string;
    charAccountId: string;
    coupleAccountId: string;
    createdAt: number;
};

export type TwAccount = {
    id: string;
    worldId: string;
    kind: TwAccountKind;
    handle: string;
    /** 小写用户名；与 worldId 组成唯一索引 */
    handleKey: string;
    name: string;
    bio: string;
    avatarUrl?: string;
    bannerUrl?: string;
    characterId?: string;
    pinnedPostId?: string;
    createdAt: number;
};

export type TwMediaKind = "image" | "video";
export type TwMediaInput = { kind: TwMediaKind; blob: Blob; width?: number; height?: number };
export type TwMedia = TwMediaInput & { id: string; worldId: string; postId: string; authorId: string; order: number; createdAt: number };

export type TwPoll = { options: string[]; endsAt: number };

export type TwPost = {
    id: string;
    worldId: string;
    authorId: string;
    /** 情侣共同账号的实际执笔人（user / char 账号 id） */
    signedBy?: string;
    text: string;
    mediaCount: number;
    /** `${worldId}#${小写标签}`，索引自带世界隔离 */
    tagKeys: string[];
    replyToId?: string;
    rootId?: string;
    quoteOfId?: string;
    poll?: TwPoll;
    createdAt: number;
};

/** 点赞 / 转发 / 收藏：主键 [postId+accountId] 保证幂等 */
export type TwReaction = { worldId: string; postId: string; accountId: string; createdAt: number };
export type TwVote = TwReaction & { option: number };
/** 关注 / 屏蔽 / 静音：主键 [fromId+toId] */
export type TwEdge = { worldId: string; fromId: string; toId: string; createdAt: number };

export type TwDraft = {
    id: string;
    worldId: string;
    accountId: string;
    text: string;
    media: TwMediaInput[];
    pollOptions?: string[];
    pollHours?: number;
    replyToId?: string;
    quoteOfId?: string;
    updatedAt: number;
};

/**
 * 谁在操作。user 只能用「User 个人账号 + 情侣账号」；
 * agent 只能用自己的账号，其中 Char 还能用情侣账号。
 */
export type TwPrincipal = { type: "user" } | { type: "agent"; accountId: string };

export type TwPostView = {
    post: TwPost;
    author: TwAccount;
    signer?: TwAccount;
    media: TwMedia[];
    likes: number;
    reposts: number;
    replies: number;
    quotes: number;
    liked: boolean;
    reposted: boolean;
    bookmarked: boolean;
    pinned: boolean;
    votes?: number[];
    myVote?: number;
    replyTo?: { postId: string; handle?: string };
    /** null = 原推已删除或对当前账号不可见 */
    quote?: TwPostView | null;
};

export type TwFeedItem = { key: string; at: number; view: TwPostView; repostedBy?: TwAccount };
export type TwTrend = { tag: string; posts: number; people: number };

export const TW_SHORT_LIMIT = 280;
export const TW_TEXT_LIMIT = 4000;
export const TW_MAX_IMAGES = 4;
export const TW_MAX_VIDEO_BYTES = 50 * 1024 * 1024;
