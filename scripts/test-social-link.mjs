// 运行：npx tsx --test scripts/test-social-link.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
const L = await import("../lib/social-link.ts");

test("只认三个平台的链接，仿冒域名和内网地址拒绝", () => {
    assert.equal(L.extractSocialUrl("3.14 复制打开抖音 https://v.douyin.com/AbC_1-x/ 看看！"), "https://v.douyin.com/AbC_1-x/");
    assert.equal(L.extractSocialUrl("看这个http://xhslink.com/a/xyz，好看"), "http://xhslink.com/a/xyz");
    for (const bad of ["https://douyin.com.evil.com/x", "https://evildouyin.com/x", "http://127.0.0.1/", "https://douyin.com:8080/x", "https://douyin.com@10.0.0.1/"]) assert.equal(L.platformOf(bad), null, bad);
});

test("解析网页：取正文、作者和白名单图片", () => {
    const html = `<meta property="og:title" content="周末 &amp; 咖啡"><script>{"desc":"第一行\\n第二行","nickname":"阿青","urlDefault":"http:\\u002F\\u002Fsns-img.xhscdn.com\\u002Fa","x":{"url_list":["https://evil.com/a.jpg"]}}</script>`;
    assert.deepEqual(L.parseSharePage(html), { title: "周末 & 咖啡", text: "第一行\n第二行", author: "阿青", images: ["https://sns-img.xhscdn.com/a"], video: "" });
});

const page = (name, data) => `<script>window.${name}=${JSON.stringify(data)}</script>`;
const img = n => `https://p3.douyinpic.com/${n}`;

test("抖音视频：不把头像当图片，取出视频地址", () => {
    const item = { desc: "看海", author: { nickname: "阿青", avatar_thumb: { url_list: [img("avatar")] } }, video: { cover: { url_list: [img("cover")] }, play_addr: { url_list: ["https://aweme.snssdk.com/aweme/v1/playwm/?video_id=1"] } } };
    const post = L.parseSharePage(page("_ROUTER_DATA", { loaderData: { p: { item_list: [item] } } }));
    assert.deepEqual(post.images, [img("cover")]);
    assert.equal(post.video, "https://aweme.snssdk.com/aweme/v1/playwm/?video_id=1");
});

test("小红书：含 undefined 的数据；图文与视频", () => {
    const note = { title: "标题", desc: "", user: { nickname: "小林" }, imageList: [{ urlDefault: "http://sns-webpic.xhscdn.com/1" }], video: { media: { stream: { h264: [{ masterUrl: "http://sns-video.xhscdn.com/v.mp4" }] } } } };
    const html = page("__INITIAL_STATE__", { a: null, note: { noteDetailMap: { x: { note } } } }).replace('"a":null', '"a":undefined');
    const post = L.parseSharePage(html);
    assert.equal(post.author, "小林");
    assert.deepEqual(post.images, ["https://sns-webpic.xhscdn.com/1"]);
    assert.equal(post.video, ""); // 有图集时按图文帖处理
    assert.equal(L.parseSharePage(page("__INITIAL_STATE__", { note: { ...note, type: "video" } })).video, "https://sns-video.xhscdn.com/v.mp4");
    delete note.imageList;
    note.video.cover = { url: "https://sns-webpic.xhscdn.com/c" };
    assert.equal(L.parseSharePage(page("__INITIAL_STATE__", { note })).video, "https://sns-video.xhscdn.com/v.mp4");
});

test("快手视频", () => {
    const photo = { caption: "做饭", userName: "老王", coverUrls: [{ url: "https://a.yximgs.com/c.jpg" }], mainMvUrls: [{ url: "https://v.kwaicdn.com/v.mp4" }] };
    const post = L.parseSharePage(page("INIT_STATE", { x: { photo } }));
    assert.deepEqual([post.text, post.author, post.video], ["做饭", "老王", "https://v.kwaicdn.com/v.mp4"]);
});

test("图集超过 4 张时全部取到", () => {
    const item = { desc: "九宫格", images: Array.from({ length: 12 }, (_, i) => ({ url_list: [img(i)] })) };
    assert.equal(L.parseSharePage(page("_ROUTER_DATA", { item })).images.length, 12);
});
