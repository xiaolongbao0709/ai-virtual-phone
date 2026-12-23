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
    assert.deepEqual(L.parseSharePage(html), { title: "周末 & 咖啡", text: "第一行\n第二行", author: "阿青", images: ["https://sns-img.xhscdn.com/a"] });
});
