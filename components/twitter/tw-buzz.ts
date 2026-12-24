import { buzzPost } from "@/lib/twitter-agent-service";
import { TwitterError } from "@/lib/twitter-service";
import type { TwWorld } from "@/lib/twitter-types";

export async function runBuzz(world: TwWorld, postId: string, toast: (text: string) => void): Promise<void> {
    try {
        const r = await buzzPost(world, postId);
        toast(r.error ?? `新增 ${r.likes} 赞、${r.reposts} 转发、${r.comments} 评论`);
    } catch (e) {
        console.warn("[Twitter] buzz failed", e);
        toast(e instanceof TwitterError ? e.message : "互动生成失败，请重试");
    }
}
