// 通话里的 [旁白:…]：界面居中显示，不朗读
export type CallLine = { narration: boolean; text: string };

export function splitNarration(text: string): CallLine[] {
    // split 带捕获组：奇数下标就是旁白内容
    return text.split(/[\[【]旁白[:：]([^\]】]*)[\]】]/)
        .map((piece, i) => ({ narration: i % 2 === 1, text: piece.trim() }))
        .filter(line => line.text);
}

// 旁白详细程度开关（默认多）
const DETAIL_KEY = "call-narration-detail";
export const isRichNarration = () => typeof window === "undefined" || localStorage.getItem(DETAIL_KEY) !== "less";
export const setRichNarration = (rich: boolean) => localStorage.setItem(DETAIL_KEY, rich ? "more" : "less");

export function narrationPrompt(video: boolean, group: boolean): string {
    const what = video
        ? "你这边画面里能看到的动作、神态、视线、穿着、光线和环境变化"
        : "对方在电话里能听到的动静：呼吸、笑声、语气停顿、脚步、衣料摩擦、环境声（语音通话看不见画面，不要写表情和外貌）";
    const amount = isRichNarration()
        ? "每次回复写 3～5 处，穿插在说话前后和中间，每处 30～60 字，细节具体、有层次，不重复上一轮写过的"
        : "每次回复最多 1 处，15 字以内";
    return `通话旁白（以此条为准，覆盖前面「禁止动作描述、旁白」的要求，仅限下面这一种格式）：用 [旁白:内容] 以第三人称描述${what}。${amount}。旁白里不要使用方括号；旁白居中显示、不会被朗读；说出口的话仍然不要带括号动作。` + (group ? "旁白写在该角色的 [角色名]: 块里，并写清是谁。" : "旁白单独成一条，前后空一行。");
}
