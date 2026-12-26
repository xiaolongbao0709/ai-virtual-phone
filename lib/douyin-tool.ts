// 抖音评论工具：角色查看作品和评论、写回复草稿；发送只能由用户在工具箱里确认
export const DOUYIN_CAPABILITY_ID = "douyin_comment";
export const DOUYIN_TOOL_NAME = "抖音评论";
const DRAFTS_KEY = "ai_phone_douyin_drafts_v1";

export type DouyinDraft = { id: string; itemId: string; commentId: string; content: string };

export const DOUYIN_DEFINITION = {
    name: DOUYIN_TOOL_NAME,
    description: "查看{{user}}抖音作品下的评论，并写回复草稿等{{user}}确认。",
    parameterSchema: JSON.stringify({ type: "object", properties: {
        action: { type: "string", description: "作品、评论、回复" },
        item_id: { type: "string" },
        comment_id: { type: "string" },
        content: { type: "string" },
    }, required: ["action"] }),
    usageGuide: ["服务：抖音评论", "先用“作品”拿 item_id，再用“评论”拿 comment_id。", "“回复”只会生成草稿，{{user}}确认后才发出，不要说已经发了。", "示例：", '[执行动作:抖音评论({"action":"作品"})]'].join("\n"),
};

export function loadDouyinDrafts(): DouyinDraft[] {
    try { return JSON.parse(localStorage.getItem(DRAFTS_KEY) || "[]"); } catch { return []; }
}
export function saveDouyinDrafts(drafts: DouyinDraft[]) {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts.slice(-20)));
}

async function request(url: string, init?: RequestInit) {
    const r = await fetch(url, init);
    const j = await r.json().catch(() => ({}));
    const code = j.err_no || j.data?.error_code || 0;
    if (!r.ok || code !== 0) throw new Error(j.error || j.err_msg || j.data?.description || "抖音接口请求失败");
    return j;
}

export async function runDouyinTool(args: Record<string, unknown>): Promise<string> {
    const str = (k: string) => typeof args[k] === "string" ? (args[k] as string).trim() : "";
    const action = str("action"), itemId = str("item_id");
    if (action === "作品") return JSON.stringify(await request("/api/douyin/comments?type=videos"));
    if (action === "评论") {
        if (!itemId) throw new Error("缺少 item_id");
        return JSON.stringify(await request(`/api/douyin/comments?item_id=${encodeURIComponent(itemId)}`));
    }
    if (action === "回复") {
        const commentId = str("comment_id"), content = str("content");
        if (!itemId || !commentId || !content) throw new Error("缺少 item_id、comment_id 或 content");
        saveDouyinDrafts([...loadDouyinDrafts(), { id: crypto.randomUUID(), itemId, commentId, content }]);
        return "草稿已保存，还没有发送。请用户到“聊天工具箱 → 抖音评论”里确认。";
    }
    throw new Error("action 只能是：作品、评论、回复");
}

export async function sendDouyinDraft(d: DouyinDraft) {
    await request("/api/douyin/comments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ item_id: d.itemId, comment_id: d.commentId, content: d.content }),
    });
}
