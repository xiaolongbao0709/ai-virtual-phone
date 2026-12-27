// 把 txt / md / docx 文档转成世界书：按标题分条目，全部设为常驻
import { createWorldBook } from "./settings-storage";
import type { WorldBookConfig } from "./settings-types";

export async function docxToText(data: ArrayBuffer): Promise<string> {
    const JSZip = (await import("jszip")).default;
    const xml = await (await JSZip.loadAsync(data)).file("word/document.xml")?.async("string");
    if (!xml) throw new Error("不是有效的 docx");
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    return Array.from(doc.getElementsByTagName("w:p")).map(p => {
        const style = p.getElementsByTagName("w:pStyle")[0]?.getAttribute("w:val") ?? "";
        const text = Array.from(p.getElementsByTagName("w:t")).map(t => t.textContent).join("");
        return /^(heading|标题|[1-6]$)/i.test(style) && text ? `# ${text}` : text;
    }).join("\n");
}

export function textToWorldBook(text: string, name: string): WorldBookConfig | null {
    const sections: { title: string; lines: string[] }[] = [{ title: name, lines: [] }];
    for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
        const heading = line.match(/^#{1,6}\s+(.+)$/);
        if (heading) sections.push({ title: heading[1].trim(), lines: [] });
        else sections[sections.length - 1].lines.push(line);
    }
    const book = createWorldBook(name);
    book.entries = sections.map(x => ({ title: x.title, content: x.lines.join("\n").trim() }))
        .filter(x => x.content)
        .map((x, i) => ({
            uid: `${book.id}-${i}`, key: x.title, comment: x.title, content: x.content,
            use_regex: false, disable: false, constant: true, position: "before_char", insertion_order: 50 + i,
        }));
    return book.entries.length ? book : null;
}
