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
    lore?: string;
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
    communityId?: string;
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

// ── AI 角色 ──

export type TwAgentStatus = "active" | "dormant" | "archived";
/** Char 的人设实时读取角色卡，这里只存运行状态；NPC 的人设在生成时写定，之后不再变 */
export type TwAgent = {
    accountId: string;
    worldId: string;
    kind: "char" | "npc";
    status: TwAgentStatus;
    age?: string;
    job?: string;
    persona?: string;
    interests?: string[];
    voice?: string;
    habits?: string;
    boundary?: string;
    background?: string;
    /** 1 很少说话 – 5 话很多 */
    activity: number;
    lastActedAt: number;
    createdAt: number;
};
export type TwRelation = { worldId: string; fromId: string; toId: string; affinity: number; label: string; updatedAt: number };
export type TwRelationChange = { id: string; worldId: string; fromId: string; toId: string; delta: number; reason: string; createdAt: number };
export type TwMemory = { id: string; worldId: string; accountId: string; text: string; importance: number; sourcePostIds: string[]; turnId: string; createdAt: number };

export type TwActionType = "post" | "reply" | "quote" | "like" | "repost" | "follow" | "unfollow" | "vote" | "status" | "join" | "dm";
/** 既是待执行队列，也是行为记录 */
export type TwAction = {
    id: string;
    worldId: string;
    /** 做决定的角色 */
    accountId: string;
    /** 用哪个账号执行（Char 可以用情侣账号） */
    asId: string;
    turnId: string;
    type: TwActionType;
    targetId?: string;
    text?: string;
    option?: number;
    communityId?: string;
    runAt: number;
    status: "pending" | "done" | "rejected";
    reason?: string;
};
export type TwUsage = { worldId: string; day: string; calls: number; failures: number };
export type TwAgentState = {
    worldId: string;
    enabled: boolean;
    dailyCalls: number;
    npcTarget: number;
    turnCount: number;
    lastTurnAt: number;
    lastBirthAt: number;
    /** User 有新动静的时间；处理完清空 */
    dirtyAt?: number;
    failStreak: number;
    lastError?: string;
    /** 世界时钟上次走到的时间 */
    lastTickAt?: number;
    /** 尚未看过的离线时段起点 */
    awayFrom?: number;
    ai?: TwAiSettings;
};
export type TwCommunity = {
    activity?: { title: string; endsAt: number }; id: string; worldId: string; name: string; about: string; rules: string; creatorId: string; createdAt: number };
export type TwMember = { worldId: string; communityId: string; accountId: string; joinedAt: number };
export type TwMessage = { image?: Blob; id: string; worldId: string; convId: string; fromId: string; toId: string; text: string; createdAt: number; readAt?: number };
export type TwSubmission = { id: string; worldId: string; text: string; status: "pending" | "approved" | "rejected"; createdAt: number };
export type TwAiSettings = { tasks?: Partial<Record<"daily" | "dm" | "birth", { configId?: string; model?: string }>>; temperature?: number; maxTokens?: number; timeoutSec?: number };
export type TwAiLog = { id: string; worldId: string; at: number; label: string; model: string; ms: number; input: number; output: number; ok: boolean; error?: string };
export type TwEvent = { id: string; worldId: string; title: string; tag: string; summary: string; startAt: number; endAt: number };
export const TW_DEFAULT_DAILY_CALLS = 30;
export const TW_DEFAULT_NPC_TARGET = 10;
