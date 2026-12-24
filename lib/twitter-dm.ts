// lib/twitter-dm.ts
// 私信：只有 User 个人账号与某个角色的一对一会话。所有读取都按双方账号限定。
import { twitterDb as db } from "./twitter-db";
import { newTwitterId, TwitterError } from "./twitter-service";
import type { TwMessage } from "./twitter-types";

export const convId = (a: string, b: string) => [a, b].sort().join("|");
export const thread = (a: string, b: string) => db.messages.where("[convId+createdAt]").between([convId(a, b), 0], [convId(a, b), Infinity]).toArray();

export async function sendDm(fromId: string, toId: string, raw: string, at = Date.now(), image?: Blob): Promise<void> {
    const text = raw.trim().slice(0, 1000) || (image ? "[图片]" : "");
    if (!text) throw new TwitterError("写点什么再发送吧");
    await db.transaction("rw", db.accounts, db.blocks, db.messages, async () => {
        const [from, to] = await db.accounts.bulkGet([fromId, toId]);
        if (!from || !to || from.worldId !== to.worldId || fromId === toId || from.kind === "couple" || to.kind === "couple") throw new TwitterError("无法发送给这个账号");
        if (await db.blocks.get([fromId, toId]) || await db.blocks.get([toId, fromId])) throw new TwitterError("由于屏蔽关系，无法私信");
        await db.messages.add({ id: newTwitterId("d"), worldId: from.worldId, convId: convId(fromId, toId), fromId, toId, text, createdAt: at, ...(image ? { image } : {}) });
    });
}

export async function markRead(toId: string, fromId: string): Promise<void> {
    await db.messages.where("toId").equals(toId).filter(m => m.fromId === fromId && !m.readAt).modify(m => { m.readAt = Date.now(); });
}

/** 角色主动找 User：上一条还没回，或 12 小时内发过，就不再发 */
export async function sendProactiveDm(fromId: string, userId: string, text: string, at: number): Promise<void> {
    const last: TwMessage | undefined = (await thread(fromId, userId)).at(-1);
    if (last && (last.fromId === fromId || at - last.createdAt < 12 * 3_600_000)) throw new TwitterError("现在不适合再发私信");
    await sendDm(fromId, userId, text, at);
}
