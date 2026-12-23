// 第三至五阶段的集成测试。运行方式同其它推特测试。
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test, beforeEach } from "node:test";

const { twitterDb: db } = await import("../lib/twitter-db.ts");
const S = await import("../lib/twitter-service.ts");
const E = await import("../lib/twitter-agent-engine.ts");
const D = await import("../lib/twitter-dm.ts");
const N = await import("../lib/twitter-notifications.ts");
const H = 3_600_000;
const make = name => S.createWorld({ name, characterId: "c1", user: { name: "我", handle: "mee" }, char: { name: "他", handle: "him" }, couple: { name: "我们", handle: "our" } });
const deps = reply => { const d = { calls: [], char: () => ({ persona: "PERSONA" }), llm: async m => { d.calls.push(m.map(x => x.content).join("\n")); return reply(); } }; return d; };
beforeEach(async () => { for (const t of db.tables) await t.clear(); });

test("隔离与权限：不能跨世界发私信或进社区；删世界不影响另一个", async () => {
    const a = await make("甲"), b = await make("乙");
    await assert.rejects(D.sendDm(a.userAccountId, b.charAccountId, "串门"));
    await assert.rejects(D.sendDm(a.coupleAccountId, a.charAccountId, "x"));
    const c = await S.createCommunity({ type: "user" }, a.userAccountId, { name: "读书", about: "", rules: "" });
    await assert.rejects(S.setMembership({ type: "user" }, b.userAccountId, c, true));
    await assert.rejects(S.createPost({ type: "agent", accountId: a.charAccountId }, { accountId: a.charAccountId, text: "未加入", communityId: c }));
    await S.setFollow({ type: "user" }, a.userAccountId, a.charAccountId, true);
    assert.deepEqual(await N.loadNotices(b, a.userAccountId), []);
    await D.sendDm(b.userAccountId, b.charAccountId, "保留");
    await S.deleteWorld(a.id);
    assert.equal(await db.communities.count(), 0);
    assert.equal(await db.messages.count(), 1);
});

test("私信回复：只调用一次，标记已读，通知不含私信", async () => {
    const w = await make("甲");
    await D.sendDm(w.userAccountId, w.charAccountId, "在吗");
    const d = deps(() => JSON.stringify({ reply: "在" }));
    assert.equal((await E.tickWorld(w, d, { foreground: true })).turn, "dm");
    const all = await D.thread(w.userAccountId, w.charAccountId);
    assert.deepEqual(all.map(m => m.text), ["在吗", "在"]);
    assert.ok(all[0].readAt);
    assert.equal((await N.loadNotices(w, w.userAccountId)).some(n => n.text === "在"), false);
});

test("离线补演：按过去时间发帖，不重复补演", async () => {
    const w = await make("甲"); await E.updateAgentSettings(w.id, { npcTarget: 0 });
    const now = Date.now();
    await db.agentState.update(w.id, { lastTickAt: now - 10 * H, lastTurnAt: now });
    let i = 0;
    const d = deps(() => JSON.stringify({ decisions: [{ actor: "him", actions: [{ type: "post", text: ["晨跑完了", "午饭踩雷", "楼下的猫又来了"][i++] }] }] }));
    await E.tickWorld(w, d, { foreground: true });
    const posts = await db.posts.toArray();
    assert.equal(posts.length, 3);
    assert.ok(posts.every(p => p.createdAt < now));
    await E.tickWorld(w, d, { foreground: true });
    assert.equal(d.calls.length, 3);
});

test("角色回合：发起世界事件、加入社区并发社区帖", async () => {
    const w = await make("甲"); await E.updateAgentSettings(w.id, { npcTarget: 0 });
    for (const n of [1, 2, 3]) await db.agents.add({ accountId: `n${n}`, worldId: w.id, kind: "npc", status: "active", activity: 3, lastActedAt: 0, createdAt: Date.now() });
    const c = await S.createCommunity({ type: "user" }, w.userAccountId, { name: "读书", about: "聊书", rules: "" });
    const d = deps(() => JSON.stringify({ event: { title: "书展开幕", tag: "书展", summary: "本地书展", hours: 24 }, decisions: [{ actor: "him", actions: [{ type: "join", community: "读书" }, { type: "post", text: "去书展淘了两本旧书", community: "读书" }] }] }));
    const r = await E.tickWorld(w, d, { foreground: true, force: true });
    assert.equal(r.error, undefined);
    await db.actions.where("worldId").equals(w.id).modify(a => { a.runAt = Date.now() - 1; });
    await E.executeDue(w.id);
    assert.equal((await db.events.toArray())[0].tag, "书展");
    assert.equal((await db.posts.toArray())[0]?.communityId, c, JSON.stringify(await db.actions.toArray()));
});
