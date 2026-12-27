// 通话里的 [旁白:…]：界面居中显示，不朗读
export type CallLine = { narration: boolean; text: string };

export function splitNarration(text: string): CallLine[] {
    // split 带捕获组：奇数下标就是旁白内容
    return text.split(/[\[【]旁白[:：]([^\]】]*)[\]】]/)
        .map((piece, i) => ({ narration: i % 2 === 1, text: piece.trim() }))
        .filter(line => line.text);
}
