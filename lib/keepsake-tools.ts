// 手记应用的工具箱工具：执行
import { KEEPSAKE_TOOLS } from "./keepsake-tool-defs";
import { kvSet } from "./kv-db";
import { loadPages } from "./exchange-diary";
import { loadCapsules } from "./time-capsule";
import { loadWishes } from "./wishlist";
import { loadAnniversaries, saveAnniversaries } from "./holiday-cards";
import { POSES, takePhoto } from "./photo-booth";
import { buildReport } from "./keepsakes";
import { deleteItem, listItems, remember, rememberItem, updateItem, type Kind } from "./keepsake-items";

export async function runKeepsakeTool(name: string, args: Record<string, unknown>, characterId: string): Promise<{ text: string; image?: string }> {
    const tool = KEEPSAKE_TOOLS.find(t => t.name === name)!;
    const str = (key: string) => String(args[key] ?? "").trim();
    const action = str("action"), id = str("id"), content = str("content"), date = str("date");
    if (!tool.actions.split("、").includes(action)) throw new Error(`action 只能是：${tool.actions}`);

    if (tool.id === "phone_status") {
        if (action === "查看") return { text: await (await import("./presence")).phoneStatus() };
        return { text: navigator.vibrate?.([300, 100, 300]) ? "已震动" : "这台设备现在震动不了" };
    }
    if (tool.id === "keepsake_booth") {
        const pose = content || POSES[0];
        return { text: `拍好了“${pose}”合照，已存进相册`, image: await takePhoto(characterId, pose) };
    }
    if (tool.id === "keepsake_report") {
        const year = new Date().getFullYear(), r = buildReport(characterId, year);
        const text = `${year} 年聊天 ${r.days} 天、${r.total} 条；常说：${r.words.map(w => w[0]).join("、")}；${r.moments.join("；")}`;
        if (action === "记忆") await remember(characterId, `report_${year}`, text);
        return { text: action === "记忆" ? "已记入记忆" : text };
    }

    const kind: Kind = tool.id === "keepsake_diary" ? "diary" : tool.id === "keepsake_capsule" ? "capsule" : tool.id === "keepsake_wish" ? "wish" : "anniversary";
    const items = listItems(kind, characterId);
    if (action === "查看") {
        // 节日卡片同时列出收到过的卡片
        const all = kind === "anniversary" ? [...items, ...listItems("card", characterId)] : items;
        return { text: all.slice(-20).map(i => `id=${i.id}｜${i.label}｜${i.text.slice(0, 300)}`).join("\n") || "还没有内容" };
    }
    if (action === "新增") {
        if (!content) throw new Error("缺少 content");
        const newId = crypto.randomUUID(), now = Date.now();
        if (kind === "diary") kvSet("exchange-diary-v1", JSON.stringify([...loadPages(), { id: newId, characterId, author: "char", text: content, createdAt: now }]));
        if (kind === "wish") kvSet("wishlist-v1", JSON.stringify([...loadWishes(), { id: newId, characterId, text: content, createdAt: new Date(now).toISOString() }]));
        if (kind === "capsule") {
            const openAt = new Date(`${date}T00:00:00`).getTime();
            if (!(openAt > now)) throw new Error("date 必须是将来的日期");
            kvSet("time-capsules-v1", JSON.stringify([...loadCapsules(), { id: newId, characterId, createdAt: now, openAt, userLetter: "", charLetter: content }]));
        }
        if (kind === "anniversary") {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("缺少 date（YYYY-MM-DD）");
            saveAnniversaries([...loadAnniversaries(), { id: newId, characterId, name: content, date, repeat: "year" }]);
        }
        return { text: `已新增，id=${newId}` };
    }

    const target: Kind = kind === "anniversary" && !items.some(i => i.id === id) ? "card" : kind;
    const item = listItems(target, characterId).find(i => i.id === id);
    if (!item) throw new Error("找不到这条内容，请先“查看”拿到正确的 id");
    if (action === "记忆") { await rememberItem(target, characterId, id); return { text: "已记入记忆" }; }
    if (target === "diary" && !item.own) throw new Error("对方写的日记不能改动");
    if (action === "删除") { await deleteItem(target, characterId, id); return { text: "已删除" }; }
    if (action === "完成") {
        const { completeWish } = await import("./wishlist");
        await completeWish(id);
        return { text: loadWishes().find(w => w.id === id)?.scene || "已盖章" };
    }
    if (!content) throw new Error("缺少 content");
    await updateItem(target, characterId, id, content);
    return { text: "已修改" };
}
