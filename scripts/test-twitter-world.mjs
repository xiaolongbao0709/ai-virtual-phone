// 运行：npx tsx --test scripts/test-twitter-world.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
const W = await import("../lib/twitter-world.ts");
const H = 3_600_000, now = 1_800_000_000_000;

test("离线补演：短暂离开不补，长时间离开最多 3 轮且都在过去 24 小时内", () => {
    assert.deepEqual(W.catchUpTimes(now - H, now), []);
    assert.deepEqual(W.catchUpTimes(0, now), []);
    assert.equal(W.catchUpTimes(now - 2 * H, now).length, 1);
    const t = W.catchUpTimes(now - 240 * H, now);
    assert.equal(t.length, 3);
    assert.deepEqual(t, [...t].sort((a, b) => a - b));
    assert.ok(t[0] > now - 24 * H && t[2] < now);
});

test("事件：阶段、冷却、拒绝残缺输入", () => {
    const e = { startAt: now, endAt: now + 8 * H };
    assert.equal(W.eventPhase(e, now + H), "刚开始");
    assert.equal(W.eventPhase(e, now + 7 * H), "尾声");
    assert.equal(W.eventPhase(e, e.endAt), "已结束");
    assert.equal(W.canStartEvent([e], e.endAt + H), false);
    assert.equal(W.canStartEvent([e], e.endAt + 13 * H), true);
    assert.equal(W.parseEvent({ title: "停电" }), null);
    assert.deepEqual(W.parseEvent({ title: "停电", tag: "#大 停电", summary: "全城", hours: 999 }), { title: "停电", tag: "大停电", summary: "全城", hours: 72 });
});

test("历史热搜：不含今天，按参与人数而不是发帖数排序", () => {
    const at = new Date(2026, 11, 20, 12).getTime();
    const p = (authorId, tag, createdAt = at) => ({ authorId, tagKeys: [`w#${tag}`], createdAt });
    const out = W.trendHistory([p("a", "刷屏"), p("a", "刷屏"), p("a", "热"), p("b", "热"), p("a", "今天", at + 48 * H)], at + 48 * H);
    assert.equal(out.length, 1);
    assert.deepEqual(out[0].tags, [{ tag: "热", people: 2 }, { tag: "刷屏", people: 1 }]);
});

test("私信：只回应 User 发出、还没处理的最后一条", () => {
    const m = (convId, fromId, createdAt, readAt) => ({ convId, fromId, createdAt, readAt });
    assert.equal(W.pendingDm([m("a", "u", 1), m("a", "npc", 2)], "u"), undefined);
    assert.equal(W.pendingDm([m("a", "u", 1, 5)], "u"), undefined);
    assert.equal(W.pendingDm([m("b", "u", 3), m("a", "u", 1), m("a", "u", 2)], "u").createdAt, 2);
});

test("日报：只算当天；推荐：关系越近权重越高", () => {
    const day = new Date(2026, 11, 22).getTime();
    const p = (id, authorId, createdAt, replyToId) => ({ id, authorId, createdAt, replyToId });
    const d = W.buildDaily({ day, userId: "u", charId: "c", posts: [p("1", "u", day + H), p("2", "c", day + 2 * H, "1"), p("3", "c", day - H)], follows: [{ fromId: "n", toId: "u", createdAt: day + 30 * H }], reactions: [] });
    assert.deepEqual([d.total, d.charPosts, d.replies, d.hot, d.newFollowers], [2, ["2"], ["2"], ["1"], []]);
    assert.ok(W.recommendBoost({ followed: true, mutual: 0, sharedTags: 0 }) > W.recommendBoost({ followed: false, mutual: 0, sharedTags: 0 }));
});

test("AI 设置与安全：参数限幅、密钥不进日志、统计按时间过滤", () => {
    assert.deepEqual(W.cleanAiSettings({ temperature: 9, maxTokens: 5, timeoutSec: "" }), { temperature: 2, maxTokens: 1000, timeoutSec: 180 });
    assert.ok(!W.redact("401 invalid key abcdef123456", "abcdef123456").includes("abcdef"));
    assert.ok(!W.redact("Authorization: Bearer sk-abcdefgh12345678").includes("abcdefgh"));
    assert.equal(W.taskOfLabel("Twitter 私信回复"), "dm");
    assert.deepEqual(W.summarizeLogs([{ at: 1, ok: true, input: 9, output: 9 }, { at: 5, ok: false, input: 2, output: 0 }], 3), { calls: 1, failed: 1, input: 2, output: 0 });
});
