// lib/twitter-db.ts
// 「Twitter」独立的 IndexedDB。已登记在 data-management/modules.ts 的「社交内容」里，
// 会随备份导出 / 恢复；新增表请只追加 version()，不要改已发布的版本。

import Dexie from "dexie";
import type { TwAccount, TwAction, TwAgent, TwAgentState, TwAiLog, TwCommunity, TwDraft, TwEdge, TwEvent, TwMedia, TwMember, TwMessage, TwMemory, TwPost, TwReaction, TwRelation, TwRelationChange, TwSubmission, TwUsage, TwVote, TwWorld } from "./twitter-types";

class TwitterDatabase extends Dexie {
    worlds!: Dexie.Table<TwWorld, string>;
    accounts!: Dexie.Table<TwAccount, string>;
    posts!: Dexie.Table<TwPost, string>;
    media!: Dexie.Table<TwMedia, string>;
    likes!: Dexie.Table<TwReaction, [string, string]>;
    reposts!: Dexie.Table<TwReaction, [string, string]>;
    bookmarks!: Dexie.Table<TwReaction, [string, string]>;
    votes!: Dexie.Table<TwVote, [string, string]>;
    follows!: Dexie.Table<TwEdge, [string, string]>;
    blocks!: Dexie.Table<TwEdge, [string, string]>;
    mutes!: Dexie.Table<TwEdge, [string, string]>;
    drafts!: Dexie.Table<TwDraft, string>;
    agents!: Dexie.Table<TwAgent, string>;
    relations!: Dexie.Table<TwRelation, [string, string]>;
    relationHistory!: Dexie.Table<TwRelationChange, string>;
    memories!: Dexie.Table<TwMemory, string>;
    actions!: Dexie.Table<TwAction, string>;
    usage!: Dexie.Table<TwUsage, [string, string]>;
    agentState!: Dexie.Table<TwAgentState, string>;
    communities!: Dexie.Table<TwCommunity, string>;
    members!: Dexie.Table<TwMember, [string, string]>;
    messages!: Dexie.Table<TwMessage, string>;
    submissions!: Dexie.Table<TwSubmission, string>;
    aiLogs!: Dexie.Table<TwAiLog, string>;
    events!: Dexie.Table<TwEvent, string>;
    lists!: Dexie.Table<{ id: string; worldId: string; ownerId: string; name: string; memberIds: string[] }, string>;

    constructor() {
        super("AiPhoneTwitterDB");
        this.version(1).stores({
            worlds: "id, createdAt",
            accounts: "id, worldId, &[worldId+handleKey]",
            posts: "id, worldId, [worldId+createdAt], [authorId+createdAt], replyToId, quoteOfId, *tagKeys",
            media: "id, worldId, postId, [authorId+createdAt]",
            likes: "[postId+accountId], worldId, postId, [accountId+createdAt]",
            reposts: "[postId+accountId], worldId, postId, [accountId+createdAt], [worldId+createdAt]",
            bookmarks: "[postId+accountId], worldId, postId, [accountId+createdAt]",
            votes: "[postId+accountId], worldId, postId",
            follows: "[fromId+toId], worldId, fromId, toId",
            blocks: "[fromId+toId], worldId, fromId, toId",
            mutes: "[fromId+toId], worldId, fromId",
            drafts: "id, worldId, [accountId+updatedAt]",
        });
        // 第二阶段：AI 角色
        this.version(2).stores({
            agents: "accountId, worldId",
            relations: "[fromId+toId], worldId, fromId, toId",
            relationHistory: "id, worldId, [fromId+toId]",
            memories: "id, worldId, [accountId+createdAt]",
            actions: "id, worldId, [worldId+status+runAt], [worldId+runAt], [accountId+runAt]",
            usage: "[worldId+day], worldId",
            agentState: "worldId",
        });
        // 第三阶段：世界事件
        this.version(3).stores({ events: "id, worldId" });
        this.version(4).stores({
            communities: "id, worldId",
            members: "[communityId+accountId], worldId, communityId",
            posts: "id, worldId, [worldId+createdAt], [authorId+createdAt], replyToId, quoteOfId, *tagKeys, communityId",
        });
        this.version(5).stores({ messages: "id, worldId, [convId+createdAt], toId" });
        this.version(6).stores({ submissions: "id, worldId" });
        this.version(7).stores({ aiLogs: "id, worldId" });
        this.version(8).stores({ lists: "id, worldId" });
    }
}

export const twitterDb = new TwitterDatabase();
