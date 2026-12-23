// lib/twitter-couple.ts
// 情侣账号投稿箱：Char 想用共同账号发的内容，User 同意后才发布。
import { twitterDb as db } from "./twitter-db";
import { createPost, TwitterError } from "./twitter-service";

export async function reviewSubmission(id: string, approve: boolean): Promise<void> {
    const item = await db.submissions.get(id);
    if (!item || item.status !== "pending") throw new TwitterError("这条投稿已经处理过了");
    const world = await db.worlds.get(item.worldId);
    if (!world) throw new TwitterError("世界不存在");
    // 推文 id 由投稿 id 推出，重复点击不会发两条
    if (approve) await createPost({ type: "agent", accountId: world.charAccountId }, { id: `p_sub_${id}`, accountId: world.coupleAccountId, text: item.text });
    await db.submissions.update(id, { status: approve ? "approved" : "rejected" });
}
