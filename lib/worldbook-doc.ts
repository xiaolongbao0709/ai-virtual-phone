// 把各种文档转成世界书：JSON 按世界书解析，其它按标题分条目，全部设为常驻
import { createWorldBook, parseWorldBookFromJson } from "./settings-storage";
import type { WorldBookConfig } from "./settings-types";

export const WORLDBOOK_DOC_EXTS = ["json", "txt", "md", "markdown", "docx", "pdf", "odt", "rtf", "html", "htm", "epub", "xlsx", "pptx", "csv", "tsv", "yaml", "yml"];
export const WORLDBOOK_ACCEPT = WORLDBOOK_DOC_EXTS.map(ext => `.${ext}`).join(",");
export const isWorldBookDoc = (path: string) => WORLDBOOK_DOC_EXTS.includes(path.split(".").pop()?.toLowerCase() ?? "");

/** 中文 txt 常见 GBK 编码，不是合法 UTF-8 时按 GB18030 读 */
export function decodeText(data: ArrayBuffer): string {
    const head = new Uint8Array(data.slice(0, 2));
    if (head[0] === 0xff && head[1] === 0xfe) return new TextDecoder("utf-16le").decode(data);
    if (head[0] === 0xfe && head[1] === 0xff) return new TextDecoder("utf-16be").decode(data);
    try { return new TextDecoder("utf-8", { fatal: true }).decode(data); }
    catch { return new TextDecoder("gb18030").decode(data); }
}

async function openZip(data: ArrayBuffer) {
    const JSZip = (await import("jszip")).default;
    return JSZip.loadAsync(data);
}

const parseXml = (xml: string) => new DOMParser().parseFromString(xml, "application/xml");
const tags = (node: Document | Element, name: string) => Array.from(node.getElementsByTagName(name));
const textOf = (node: Element, name: string) => tags(node, name).map(t => t.textContent).join("");

export async function docxToText(data: ArrayBuffer): Promise<string> {
    const xml = await (await openZip(data)).file("word/document.xml")?.async("string");
    if (!xml) throw new Error("不是有效的 docx");
    return tags(parseXml(xml), "w:p").map(p => {
        const style = p.getElementsByTagName("w:pStyle")[0]?.getAttribute("w:val") ?? "";
        const text = textOf(p, "w:t");
        return /^(heading|标题|[1-6]$)/i.test(style) && text ? `# ${text}` : text;
    }).join("\n");
}

async function odtToText(data: ArrayBuffer): Promise<string> {
    const xml = await (await openZip(data)).file("content.xml")?.async("string");
    if (!xml) throw new Error("不是有效的 odt");
    return Array.from(parseXml(xml).getElementsByTagName("*"))
        .filter(el => el.nodeName === "text:h" || el.nodeName === "text:p")
        .map(el => el.nodeName === "text:h" ? `# ${el.textContent}` : el.textContent)
        .join("\n");
}

export function htmlToText(html: string): string {
    const doc = new DOMParser().parseFromString(html, "text/html");
    let out = "";
    const walk = (node: Node) => {
        if (node.nodeType === 3) { out += (node.textContent ?? "").replace(/\s+/g, " "); return; }
        if (node.nodeType !== 1) return;
        const tag = (node as Element).tagName.toLowerCase();
        if (["script", "style", "head", "title", "nav"].includes(tag)) return;
        if (tag === "br") { out += "\n"; return; }
        const block = /^(p|div|li|tr|h[1-6]|section|article|ul|ol|table|blockquote|pre)$/.test(tag);
        if (block) out += "\n";
        if (/^h[1-6]$/.test(tag)) out += "# ";
        node.childNodes.forEach(walk);
        if (/^(td|th)$/.test(tag)) out += "\t";
        if (block) out += "\n";
    };
    walk(doc.body ?? doc.documentElement);
    return out.replace(/[ \t]*\n[ \t]*/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

async function epubToText(data: ArrayBuffer): Promise<string> {
    const zip = await openZip(data);
    const read = async (path: string) => await zip.file(path)?.async("string") ?? "";
    const opfPath = parseXml(await read("META-INF/container.xml")).getElementsByTagName("rootfile")[0]?.getAttribute("full-path");
    if (!opfPath) throw new Error("不是有效的 epub");
    const opf = parseXml(await read(opfPath));
    const base = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
    const hrefs = new Map(tags(opf, "item").map(item => [item.getAttribute("id"), item.getAttribute("href")]));
    const chapters: string[] = [];
    for (const ref of tags(opf, "itemref")) {
        const href = hrefs.get(ref.getAttribute("idref"));
        if (href) chapters.push(htmlToText(await read(base + decodeURIComponent(href))));
    }
    return chapters.join("\n\n");
}

const byNumber = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/** 每个工作表一个条目，一行一条记录 */
async function xlsxToText(data: ArrayBuffer): Promise<string> {
    const zip = await openZip(data);
    const read = async (path: string) => await zip.file(path)?.async("string") ?? "";
    const shared = tags(parseXml(await read("xl/sharedStrings.xml")), "si").map(si => textOf(si, "t"));
    const names = tags(parseXml(await read("xl/workbook.xml")), "sheet").map(s => s.getAttribute("name"));
    const files = Object.keys(zip.files).filter(f => /^xl\/worksheets\/sheet\d+\.xml$/.test(f)).sort(byNumber);
    if (!files.length) throw new Error("不是有效的 xlsx");
    const sheets = await Promise.all(files.map(async (file, i) => {
        const rows = tags(parseXml(await read(file)), "row").map(row => tags(row, "c").map(c => {
            const value = c.getElementsByTagName("v")[0]?.textContent ?? "";
            const type = c.getAttribute("t");
            return type === "s" ? shared[Number(value)] ?? "" : type === "inlineStr" ? textOf(c, "t") : value;
        }).filter(Boolean).join(" | ")).filter(Boolean);
        return `# ${names[i] || `工作表${i + 1}`}\n${rows.join("\n")}`;
    }));
    return sheets.join("\n");
}

/** 每页幻灯片一个条目 */
async function pptxToText(data: ArrayBuffer): Promise<string> {
    const zip = await openZip(data);
    const files = Object.keys(zip.files).filter(f => /^ppt\/slides\/slide\d+\.xml$/.test(f)).sort(byNumber);
    if (!files.length) throw new Error("不是有效的 pptx");
    const slides = await Promise.all(files.map(async (file, i) => {
        const lines = tags(parseXml(await zip.file(file)!.async("string")), "a:p").map(p => textOf(p, "a:t")).filter(Boolean);
        return `# 第 ${i + 1} 页\n${lines.join("\n")}`;
    }));
    return slides.join("\n");
}

export function rtfToText(rtf: string): string {
    const skip = /^(fonttbl|colortbl|stylesheet|info|pict|header|footer|themedata|datastore|listtable|listoverridetable|generator)$/;
    const gbk = new TextDecoder("gb18030");
    const stack: boolean[] = [];
    let out = "", hidden = false, bytes: number[] = [], fallback = 0;
    const flush = () => { if (bytes.length) { out += gbk.decode(new Uint8Array(bytes)); bytes = []; } };
    const re = /\\'([0-9a-fA-F]{2})|\\([a-zA-Z]+)(-?\d+)? ?|\\([^a-zA-Z'])|([{}])|[\r\n]+|([^\\{}\r\n])/g;
    for (let m = re.exec(rtf); m; m = re.exec(rtf)) {
        const [, hex, word, num, symbol, brace, char] = m;
        if (hex) { if (fallback) fallback--; else if (!hidden) bytes.push(parseInt(hex, 16)); continue; }
        if (char) { if (fallback) fallback--; else if (!hidden) { flush(); out += char; } continue; }
        flush();
        if (brace === "{") stack.push(hidden);
        else if (brace === "}") hidden = stack.pop() ?? false;
        else if (symbol === "*") hidden = true;
        else if (symbol && !hidden && "{}\\".includes(symbol)) out += symbol;
        else if (word && skip.test(word)) hidden = true;
        else if (word && !hidden) {
            if (word === "par" || word === "line") out += "\n";
            else if (word === "tab") out += "\t";
            else if (word === "u") { out += String.fromCharCode((Number(num) + 65536) % 65536); fallback = 1; }
        }
    }
    flush();
    return out;
}

async function pdfToText(data: ArrayBuffer): Promise<string> {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
    const task = pdfjs.getDocument({
        data: new Uint8Array(data.slice(0)),
        // 部分中文 PDF 没内嵌字符映射表，需要时从 CDN 取
        cMapUrl: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjs.version}/cmaps/`,
        cMapPacked: true,
    });
    try {
        const doc = await task.promise;
        const pages: string[] = [];
        for (let n = 1; n <= doc.numPages; n++) {
            const content = await (await doc.getPage(n)).getTextContent();
            pages.push(content.items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : "") : "").join(""));
        }
        const text = pages.join("\n");
        if (!text.trim()) throw new Error("这个 PDF 里没有可提取的文字（多半是扫描件）");
        return text;
    } finally {
        await task.destroy();
    }
}

const READERS: Record<string, (data: ArrayBuffer) => Promise<string>> = {
    docx: docxToText, odt: odtToText, epub: epubToText, xlsx: xlsxToText, pptx: pptxToText, pdf: pdfToText,
    html: async data => htmlToText(decodeText(data)),
    htm: async data => htmlToText(decodeText(data)),
    rtf: async data => rtfToText(decodeText(data)),
};

/** 解析任意支持格式的文件；内容对不上返回 null，读不了则抛出带原因的错误 */
export async function fileToWorldBook(data: ArrayBuffer, filename: string): Promise<WorldBookConfig | null> {
    const ext = filename.split(".").pop()?.toLowerCase() ?? "";
    const name = filename.replace(/\.[^.]+$/, "") || "导入的世界书";
    if (ext === "doc") throw new Error("不支持旧版 .doc，请另存为 .docx 再导入");
    if (!WORLDBOOK_DOC_EXTS.includes(ext)) throw new Error(`不支持 .${ext} 文件`);
    if (ext === "json") return parseWorldBookFromJson(decodeText(data), name);
    return textToWorldBook(READERS[ext] ? await READERS[ext](data) : decodeText(data), name);
}

export function textToWorldBook(text: string, name: string): WorldBookConfig | null {
    const sections: { title: string; lines: string[] }[] = [{ title: name, lines: [] }];
    const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
    // 没有 # 标题时，认单独成行的【标题】和“第X章”
    const pattern = lines.some(l => /^#{1,6}\s+\S/.test(l))
        ? /^#{1,6}\s+(.+)$/
        : /^\s*(?:【([^【】]{1,30})】|(第[0-9零一二三四五六七八九十百千两]+[章节卷回](?:[\s:：].{0,30})?))\s*$/;
    for (const line of lines) {
        const match = line.match(pattern);
        const heading = match && [match[0], match[1] ?? match[2]];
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
