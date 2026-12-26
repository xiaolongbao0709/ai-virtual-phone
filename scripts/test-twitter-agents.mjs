// 「Twitter」AI 角色引擎测试（用假模型，不联网）。运行：
//   npm i --no-save tsx fake-indexeddb && npx tsx --test scripts/test-twitter-agents.mjs
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test, beforeEach } from "node:test";

const { twitterDb: db } = await import("../lib/twitter-db.ts");
const S = await import("../lib/twitter-service.ts");
const E = await import("../lib/twitter-agent-engine.ts");
const P = await import("../lib/twitter-agent-prompt.ts");
const Q = await import("../lib/twitter-queries.ts");

const make = () => S.createWorld({ name: "世界", characterId: "c1", user: { name: "我", handle: "mee" }, char: { name: "他", handle: "him" }, couple: { name: "我们", handle: "our" } });
const mine = (w, text, extra = {}) => S.createPost(S.AS_USER, { accountId: w.userAccountId, text, ...extra });
const person = (handle, extra = {}) => ({ name: `名${handle}`, handle, job: "厨师", persona: "直爽", background: "开店", interests: ["吃"], voice: "短句", habits: "深夜", boundary: "家事", activity: 3, knows: [], follows: [], ...extra });
const decide = (...d) => JSON.stringify({ decisions: d });
/** replies: 依次返回；函数会收到提示词 */
const deps = (...replies) => { const d = { calls: [], char: () => ({ persona: "PERSONA_SECRET", userBio: "BIO_SECRET" }), llm: async m => { d.calls.push(m.map(x => x.content).join("\n")); const r = replies.shift() ?? decide(); if (r instanceof Error) throw r; return typeof r === "function" ? r(d.calls.at(-1)) : r; } }; return d; };
const aliasOf = (prompt, text) => prompt.match(new RegExp(`\\[(p\\d+)\\][^\\n]*${text}`))[1];
/** 让排队的动作立刻到期 */
const flush = async w => { await db.actions.where("worldId").equals(w.id).modify(a => { if (a.status === "pending") a.runAt = Date.now() - 1; }); return E.executeDue(w.id); };
const force = { foreground: true, force: true };
const noNpc = w => E.updateAgentSettings(w.id, { npcTarget: 0 });
const dirtyNow = w => db.agentState.update(w.id, { dirtyAt: Date.now() - 20_000 });

beforeEach(async () => { for (const t of db.tables) await t.clear(); });

test("诞生 NPC：重名用户名自动区分、关系落库、不能凭空与 User / Char 有旧交", async () => {
    const w = await make();
    const d = deps("```json\n" + JSON.stringify({ people: [person("mee", { knows: [{ handle: "him", label: "前任", affinity: 90 }, { handle: "bob", label: "老乡", affinity: 40 }], follows: ["him"] }), person("bob"), { name: "残缺" }] }) + "\n```");
    assert.equal((await E.tickWorld(w, d, force)).turn, "birth");
    const rows = await Q.loadAgents(w.id);
    assert.deepEqual(rows.map(r => r.account.handle).sort(), ["bob", "mee_2"]);
    const rel = await db.relations.toArray();
    assert.equal(rel.length, 1);
    assert.equal(rel[0].label, "老乡");
    assert.equal((await Q.loadProfile(w.charAccountId, w.userAccountId)).followers, 2);
});

test("回合：发推、回复、点赞排队后执行，时间不早于目标，记忆和关系落库", async () => {
    const w = await make(); await E.ensureState(w.id); await noNpc(w);
    await mine(w, "今天好冷"); await dirtyNow(w);
    const d = deps(prompt => decide({ actor: "@him", actions: [{ type: "reply", target: aliasOf(prompt, "今天好冷"), text: "多穿点" }, { type: "like", target: aliasOf(prompt, "今天好冷") }, { type: "post", text: "冲了一卷过期胶片", account: "couple" }], memory: "对方说冷", importance: 3, feelings: [{ to: "mee", delta: 99, label: "恋人", why: "关心" }] }));
    const r = await E.tickWorld(w, d, { foreground: false });
    assert.deepEqual([r.turn, r.error], ["react", undefined]);
    assert.equal(await db.posts.count(), 1, "还没到时间不应出现");
    assert.equal(await flush(w), 3);
    const posts = await db.posts.toArray();
    const reply = posts.find(p => p.text === "多穿点");
    assert.equal(posts.some(p => p.text.includes("胶片")), false, "共同账号要先审批");
    const C = await import("../lib/twitter-couple.ts");
    const [pending] = await db.submissions.toArray();
    await C.reviewSubmission(pending.id, true);
    await assert.rejects(C.reviewSubmission(pending.id, true));
    const couple = (await db.posts.toArray()).find(p => p.text.includes("胶片"));
    assert.ok(reply.createdAt > posts.find(p => p.text === "今天好冷").createdAt - 1);
    assert.deepEqual([couple.authorId, couple.signedBy], [w.coupleAccountId, w.charAccountId]);
    assert.equal((await db.relations.toArray())[0].affinity, 78, "单次变化被限制在 8 以内");
    const mem = (await db.memories.toArray())[0];
    assert.equal(mem.sourcePostIds.length, 1);
    assert.equal((await db.agentState.get(w.id)).dirtyAt, undefined);
});

test("越权与非法动作全部拦下", async () => {
    const w = await make(); await E.ensureState(w.id);
    await E.birthNpcs(w, 1, deps(JSON.stringify({ people: [person("bob")] })));
    await noNpc(w);
    await db.agentState.update(w.id, { turnCount: 1 });
    const d = deps(decide({ actor: "bob", actions: [{ type: "post", text: "想用情侣号", account: "couple" }, { type: "reply", target: "p99", text: "x" }, { type: "delete_all" }] }, { actor: "mee", actions: [{ type: "post", text: "冒充用户" }] }));
    assert.equal((await E.tickWorld(w, d, force)).turn, "npc");
    await flush(w);
    const posts = await db.posts.toArray();
    assert.equal(posts.length, 1);
    assert.equal((await db.accounts.get(posts[0].authorId)).handle, "bob");
    assert.equal(await db.actions.where("worldId").equals(w.id).filter(a => a.status === "rejected").count(), 2);
});

test("重复发言、超长、重复执行都不会多出推文", async () => {
    const w = await make(); await E.ensureState(w.id); await noNpc(w);
    const say = (...t) => decide({ actor: "him", actions: t.map(text => ({ type: "post", text })) });
    const d = deps(say("今天去海边拍了日出，风很大"), say("今天去海边拍了日出，风好大！", "长".repeat(300)));
    await E.tickWorld(w, d, force); await flush(w);
    await E.tickWorld(w, d, force); await flush(w);
    assert.equal(await db.posts.count(), 1);
    await db.actions.where("worldId").equals(w.id).modify(a => { if (a.text?.endsWith("很大")) a.status = "pending"; });
    await E.executeDue(w.id);
    assert.equal(await db.posts.count(), 1);
});

test("额度：用完即停，日常活动给回应留 30%，关闭后不再自动运行", async () => {
    const w = await make(); await E.ensureState(w.id);
    await E.updateAgentSettings(w.id, { npcTarget: 0, dailyCalls: 10 });
    const d = deps();
    for (let i = 0; i < 12; i++) { await db.agentState.update(w.id, { lastTurnAt: 0 }); await E.tickWorld(w, d, { foreground: true }); }
    assert.equal(d.calls.length, 7);
    await mine(w, "在吗"); await dirtyNow(w);
    assert.equal((await E.tickWorld(w, d, { foreground: true })).turn, "react");
    for (let i = 0; i < 9; i++) await E.tickWorld(w, d, force);
    assert.equal(d.calls.length, 10);
    assert.equal(await E.usageToday(w.id), 10);
    await E.updateAgentSettings(w.id, { dailyCalls: 50, enabled: false });
    await db.agentState.update(w.id, { lastTurnAt: 0 });
    assert.equal((await E.tickWorld(w, d, { foreground: true })).turn, undefined);
});

test("模型出错：记录原因并退避，不清掉待回应标记，恢复后继续", async () => {
    const w = await make(); await E.ensureState(w.id); await noNpc(w);
    await mine(w, "hi there"); await dirtyNow(w);
    const d = deps(new Error("401 密钥无效"), "抱歉我不能", decide());
    assert.match((await E.tickWorld(w, d, { foreground: true })).error, /401/);
    assert.equal((await E.tickWorld(w, d, { foreground: true })).turn, undefined, "退避期内不重试");
    await db.agentState.update(w.id, { lastTurnAt: 0 });
    assert.match((await E.tickWorld(w, d, { foreground: true })).error, /格式/);
    assert.ok((await db.agentState.get(w.id)).dirtyAt);
    await db.agentState.update(w.id, { lastTurnAt: 0 });
    const ok = await E.tickWorld(w, d, { foreground: true });
    assert.deepEqual([ok.turn, ok.error], ["react", undefined]);
    assert.equal((await db.agentState.get(w.id)).failStreak, 0);
});

test("隐私：Char 人设不进 NPC 的回合；被屏蔽者看不到 User 的推文", async () => {
    const w = await make(); await E.ensureState(w.id);
    const [bob] = await E.birthNpcs(w, 1, deps(JSON.stringify({ people: [person("bob")] })));
    await noNpc(w);
    await mine(w, "只给朋友看的话");
    await S.setBlock(S.AS_USER, w.userAccountId, bob.id, true);
    await db.agentState.update(w.id, { turnCount: 1, dirtyAt: undefined });
    const d = deps();
    assert.equal((await E.tickWorld(w, d, force)).turn, "npc");
    assert.ok(!d.calls[0].includes("PERSONA_SECRET") && !d.calls[0].includes("BIO_SECRET"));
    assert.ok(!d.calls[0].includes("只给朋友看的话"));
});

test("被 @ 的 NPC 一定参与回应；归档的角色不行动但历史保留", async () => {
    const w = await make(); await E.ensureState(w.id);
    const people = await E.birthNpcs(w, 6, deps(JSON.stringify({ people: ["aaa", "bbb", "ccc", "ddd", "eee", "fff"].map(h => person(h)) })));
    await noNpc(w);
    await mine(w, "@fff 你怎么看"); await dirtyNow(w);
    const d = deps(prompt => decide({ actor: "fff", actions: [{ type: "reply", target: aliasOf(prompt, "你怎么看"), text: "躺着看" }] }));
    await E.tickWorld(w, d, { foreground: true });
    assert.ok(d.calls[0].includes("## @fff"));
    const fff = people.find(p => p.handle === "fff");
    await E.setAgentStatus(fff.id, "archived");
    await flush(w);
    assert.equal(await db.posts.count(), 1);
    assert.equal((await db.actions.where("worldId").equals(w.id).first()).reason, "角色已归档");
    await assert.rejects(E.setAgentStatus(w.charAccountId, "archived"), /只能管理 NPC/);
});

test("队列在重启后继续：到期动作按原定时间落库；删除世界清空所有 AI 数据", async () => {
    const w = await make(); await E.ensureState(w.id); await noNpc(w);
    await E.tickWorld(w, deps(decide({ actor: "him", actions: [{ type: "post", text: "半夜睡不着" }], memory: "失眠了", importance: 2 })), force);
    const at = Date.now() - 3 * 3_600_000;
    await db.actions.where("worldId").equals(w.id).modify({ runAt: at });
    db.close(); await db.open();
    await E.executeDue(w.id);
    assert.equal((await db.posts.toArray())[0].createdAt, at);
    await S.deleteWorld(w.id);
    for (const t of db.tables) assert.equal(await t.count(), 0, t.name);
});

test("解析：能修复常见坏 JSON，夹带思考内容也不受影响", () => {
    const [d] = P.parseDecisions('<think>{"a":1}</think>好的：{"decisions":[{"actor":"@Him","actions":[{"type":"like","target":"p1"},],"importance":"9"}]}');
    assert.deepEqual([d.actor, d.actions[0].target, d.importance], ["him", "p1", 5]);
    assert.equal(P.parseDecisions("no"), null);
});
