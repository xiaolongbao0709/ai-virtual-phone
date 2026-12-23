// 「Twitter」数据层测试。运行：
//   npm i --no-save tsx fake-indexeddb && npx tsx --test scripts/test-twitter.mjs
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test, beforeEach } from "node:test";

const { twitterDb: db } = await import("../lib/twitter-db.ts");
const S = await import("../lib/twitter-service.ts");
const Q = await import("../lib/twitter-queries.ts");
const ME = S.AS_USER;

const make = (n = "A") => S.createWorld({
    name: `世界${n}`, characterId: "c1",
    user: { name: "我", handle: "mee" }, char: { name: "他", handle: "him" }, couple: { name: "我们", handle: "our" },
});
const addNpc = async (world, handle) => {
    const row = { id: `npc_${world.id}_${handle}`, worldId: world.id, kind: "npc", handle, handleKey: handle.toLowerCase(), name: handle, bio: "", createdAt: Date.now() };
    await db.accounts.add(row);
    return row;
};
const post = (w, text, extra = {}) => S.createPost(ME, { accountId: w.userAccountId, text, ...extra });
const png = () => new Blob(["x"], { type: "image/png" });

beforeEach(async () => { for (const t of db.tables) await t.clear(); });

test("创建世界：三个账号 + 四条真实关注；重名被拒且不留残留", async () => {
    const w = await make();
    assert.deepEqual(await Q.worldStats(w.id), { accounts: 3, posts: 0, follows: 4, likes: 0, reposts: 0 });
    await assert.rejects(S.createWorld({ name: "x", characterId: "c", user: { name: "a", handle: "same" }, char: { name: "b", handle: "SAME" }, couple: { name: "c", handle: "ccc" } }), /不能重复/);
    assert.equal(await db.worlds.count(), 1);
});

test("世界隔离：跨世界回复 / 点赞 / 关注全部拒绝，标签和搜索不串", async () => {
    const a = await make("A"), b = await make("B");
    const pa = await post(a, "只在 A #秘密");
    await assert.rejects(S.setLike(ME, b.userAccountId, pa.id, true), /已不存在/);
    await assert.rejects(post(b, "回", { replyToId: pa.id }), /已不存在/);
    await assert.rejects(post(b, "引", { quoteOfId: pa.id }), /已不存在/);
    await assert.rejects(S.setFollow(ME, b.userAccountId, a.charAccountId, true), /账号不存在/);
    assert.equal((await Q.loadTrends(b.id, b.userAccountId)).length, 0);
    assert.equal((await Q.searchWorld(b.id, b.userAccountId, "#秘密", 10)).items.length, 0);
    assert.equal((await Q.searchWorld(a.id, a.userAccountId, "#秘密", 10)).items.length, 1);
    await S.deleteWorld(a.id);
    assert.equal(await db.posts.count(), 0);
    assert.equal(await db.accounts.where("worldId").equals(b.id).count(), 3);
    assert.equal(await db.follows.count(), 4);
});

test("权限：User 不能冒用 Char；Char 不能冒用 User；双方都能用情侣账号并署名", async () => {
    const w = await make();
    const asChar = { type: "agent", accountId: w.charAccountId };
    await assert.rejects(S.createPost(ME, { accountId: w.charAccountId, text: "冒充" }), /没有权限/);
    await assert.rejects(S.createPost(asChar, { accountId: w.userAccountId, text: "冒充" }), /没有权限/);
    const p1 = await S.createPost(ME, { accountId: w.coupleAccountId, text: "我写的" });
    const p2 = await S.createPost(asChar, { accountId: w.coupleAccountId, text: "他写的" });
    assert.equal(p1.signedBy, w.userAccountId);
    assert.equal(p2.signedBy, w.charAccountId);
    const npc = await addNpc(w, "npc1");
    await assert.rejects(S.createPost({ type: "agent", accountId: npc.id }, { accountId: w.coupleAccountId, text: "x" }), /没有权限/);
    await assert.rejects(S.createPost({ type: "agent", accountId: w.userAccountId }, { accountId: w.userAccountId, text: "x" }), /没有权限/);
    const own = await S.createPost(asChar, { accountId: w.charAccountId, text: "他的" });
    await assert.rejects(S.deletePost(ME, own.id), /没有权限/);
});

test("幂等：并发重复发布、点赞、转发、关注都只算一次", async () => {
    const w = await make();
    await Promise.all([1, 2, 3].map(() => post(w, "同一条", { id: "fixed" })));
    assert.equal(await db.posts.count(), 1);
    await Promise.all([1, 2, 3].map(() => S.setLike(ME, w.userAccountId, "fixed", true)));
    await Promise.all([1, 2].map(() => S.setRepost(ME, w.coupleAccountId, "fixed", true)));
    await S.setFollow(ME, w.userAccountId, w.charAccountId, true);
    const t = await Q.loadThread("fixed", w.userAccountId);
    assert.deepEqual([t.focus.likes, t.focus.reposts, t.focus.liked, t.focus.reposted], [1, 1, true, false]);
    await S.setLike(ME, w.userAccountId, "fixed", false);
    await S.setLike(ME, w.userAccountId, "fixed", false);
    assert.equal((await Q.loadThread("fixed", w.userAccountId)).focus.likes, 0);
    assert.equal(await db.follows.count(), 4);
});

test("时间线：回复不进首页；转发合并去重；引用与删除后的占位", async () => {
    const w = await make();
    const a = await post(w, "第一条");
    const r = await post(w, "回复", { replyToId: a.id });
    const q = await post(w, "引用", { quoteOfId: a.id });
    const r2 = await post(w, "回复的回复", { replyToId: r.id });
    assert.equal(r2.rootId, a.id);
    await S.setRepost(ME, w.coupleAccountId, a.id, true);
    let feed = await Q.loadFeed(w, w.userAccountId, "following", 20);
    assert.deepEqual(feed.items.map(i => i.view.post.id).sort(), [a.id, q.id].sort());
    assert.equal(feed.items.find(i => i.view.post.id === a.id).repostedBy.id, w.coupleAccountId);
    const thread = await Q.loadThread(r2.id, w.userAccountId);
    assert.deepEqual(thread.ancestors.map(v => v.post.id), [a.id, r.id]);
    await S.setPinned(ME, a.id, true);
    await S.deletePost(ME, a.id);
    assert.equal(await db.reposts.count(), 0);
    assert.equal((await db.accounts.get(w.userAccountId)).pinnedPostId, undefined);
    feed = await Q.loadFeed(w, w.userAccountId, "following", 20);
    assert.equal(feed.items[0].view.quote, null);
    assert.equal((await Q.loadThread(r.id, w.userAccountId)).missingParent, true);
});

test("分页：more 只在确实还有内容时为真", async () => {
    const w = await make();
    for (let i = 0; i < 5; i++) await post(w, `第${i}条`);
    assert.equal((await Q.loadFeed(w, w.userAccountId, "following", 4)).more, true);
    const all = await Q.loadFeed(w, w.userAccountId, "following", 5);
    assert.deepEqual([all.items.length, all.more], [5, false]);
    assert.equal((await Q.loadProfileFeed(w.userAccountId, w.userAccountId, "posts", 2)).items.length, 2);
});

test("投票：一账号一票、截止后不可投、选项校验", async () => {
    const w = await make();
    const p = await post(w, "吃什么", { poll: { options: ["火锅", "寿司"], hours: 1 } });
    await S.votePoll(ME, w.userAccountId, p.id, 1);
    await assert.rejects(S.votePoll(ME, w.userAccountId, p.id, 0), /已经投过/);
    await S.votePoll(ME, w.coupleAccountId, p.id, 0);
    const { focus } = await Q.loadThread(p.id, w.userAccountId);
    assert.deepEqual([focus.votes, focus.myVote], [[1, 1], 1]);
    await db.posts.update(p.id, { "poll.endsAt": Date.now() - 1 });
    await assert.rejects(S.votePoll({ type: "agent", accountId: w.charAccountId }, w.charAccountId, p.id, 0), /已结束/);
    await assert.rejects(post(w, "x", { poll: { options: ["一样", "一样"], hours: 1 } }), /不能重复/);
});

test("屏蔽：解除双向关注、内容互不可见、无法互动；情侣账号不可屏蔽", async () => {
    const w = await make();
    const npc = await addNpc(w, "bob");
    const asBob = { type: "agent", accountId: npc.id };
    const p = await S.createPost(asBob, { accountId: npc.id, text: "bob 说" });
    await S.setFollow(ME, w.userAccountId, npc.id, true);
    assert.equal((await Q.loadFeed(w, w.userAccountId, "following", 9)).items.length, 1);
    await S.setBlock(ME, w.userAccountId, npc.id, true);
    for (const tab of ["following", "foryou"]) assert.equal((await Q.loadFeed(w, w.userAccountId, tab, 9)).items.length, 0);
    assert.equal(await Q.loadThread(p.id, w.userAccountId), null);
    await assert.rejects(S.setLike(ME, w.userAccountId, p.id, true), /屏蔽/);
    const mine = await post(w, "我的");
    await assert.rejects(S.setLike(asBob, npc.id, mine.id, true), /屏蔽/);
    await assert.rejects(S.setFollow(asBob, npc.id, w.userAccountId, true), /屏蔽/);
    assert.equal((await Q.loadPeople("blocks", w.userAccountId, w.userAccountId)).length, 1);
    await assert.rejects(S.setBlock(ME, w.userAccountId, w.coupleAccountId, true), /不能参与/);
});

test("静音：只从信息流隐藏，主页仍可见", async () => {
    const w = await make();
    await S.createPost({ type: "agent", accountId: w.charAccountId }, { accountId: w.charAccountId, text: "hi" });
    await S.setMute(ME, w.userAccountId, w.charAccountId, true);
    assert.equal((await Q.loadFeed(w, w.userAccountId, "following", 9)).items.length, 0);
    assert.equal((await Q.loadProfileFeed(w.charAccountId, w.userAccountId, "posts", 9)).items.length, 1);
});

test("媒体与草稿：相册、限制、发布后草稿清除", async () => {
    const w = await make();
    const media = [{ kind: "image", blob: png() }, { kind: "image", blob: png() }];
    const draftId = await S.saveDraft(ME, { accountId: w.coupleAccountId, text: "草稿", media });
    assert.equal((await Q.loadDrafts(w.coupleAccountId)).length, 1);
    await S.createPost(ME, { accountId: w.coupleAccountId, text: "", media, draftId });
    assert.equal((await Q.loadDrafts(w.coupleAccountId)).length, 0);
    assert.equal((await Q.loadAlbum(w.coupleAccountId, 9)).length, 2);
    await assert.rejects(post(w, "x", { media: Array(5).fill(media[0]) }), /最多 4/);
    await assert.rejects(post(w, "x", { media: [media[0], { kind: "video", blob: png() }] }), /混排/);
    await assert.rejects(post(w, "   "), /写点什么/);
});

test("资料：用户名在世界内唯一，保留置顶；标签支持中文与去重", async () => {
    const w = await make();
    const p = await post(w, "#早安 ＃早安 hi #Day_1");
    assert.deepEqual(p.tagKeys, [`${w.id}#早安`, `${w.id}#day_1`]);
    await S.setPinned(ME, p.id, true);
    await assert.rejects(S.updateProfile(ME, w.userAccountId, { name: "我", handle: "HIM" }), /已被占用/);
    await S.updateProfile(ME, w.userAccountId, { name: "新名", handle: "Me2", bio: "你好" });
    const row = await Q.accountByHandle(w.id, "me2");
    assert.deepEqual([row.name, row.pinnedPostId], ["新名", p.id]);
    await assert.rejects(S.updateProfile(ME, w.charAccountId, { name: "x", handle: "xxx" }), /没有权限/);
});

test("情侣账号的时间线自动包含两位主人，但不产生关注记录", async () => {
    const w = await make();
    await post(w, "我的日常");
    await S.createPost({ type: "agent", accountId: w.charAccountId }, { accountId: w.charAccountId, text: "他的日常" });
    assert.equal((await Q.loadFeed(w, w.coupleAccountId, "following", 9)).items.length, 2);
    assert.equal((await Q.loadProfile(w.coupleAccountId, w.userAccountId)).following, 0);
});
