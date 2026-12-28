// 网页 HTML 转成纯文本（标题、简介、正文）
const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };
const decode = (s: string) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, name: string) => {
    if (name[0] !== "#") return entities[name.toLowerCase()] ?? all;
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
});

export function htmlToText(html: string): { title: string; text: string } {
    const title = decode(html.match(/<title[^>]*>([^<]*)/i)?.[1] ?? "").trim().slice(0, 200);
    const description = decode(html.match(/<meta[^>]*(?:name|property)=["'](?:og:)?description["'][^>]*>/i)?.[0].match(/content=(["'])([\s\S]*?)\1/i)?.[2] ?? "").trim();
    const body = decode(html
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/<(script|style|noscript|svg|head|title|nav|footer|template)\b[\s\S]*?<\/\1>/gi, "")
        .replace(/<\/?(p|div|br|li|h[1-6]|tr|section|article)\b[^>]*>/gi, "\n")
        .replace(/<[^>]+>/g, ""))
        .split("\n").map(line => line.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
    return { title, text: [description, body].filter(Boolean).join("\n").slice(0, 20_000) };
}
