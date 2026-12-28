// 防止角色“自导自演”：替用户说话、编造用户的回应、一个人演两个人。

export function noPuppetHint(userName: string, charName: string, offline = false): string {
    const who = charName || "你扮演的角色";
    return [
        "<reply_boundary>",
        `本次只输出${who}自己这一轮的回应，写完就停下，等${userName}本人回复。`,
        `- ${userName}说的话、做的事、想法和决定只由${userName}本人给出：不要代写，不要续写，不要假设对方已经回答。`,
        `- 只有聊天记录里实际出现过的内容才算${userName}说过、做过；没出现过的不要当作发生过。`,
        offline
            ? `- 叙事里可以写${who}的言行和环境变化；涉及${userName}的下一步时，停在那里交给对方。`
            : `- 不要输出“${userName}：……”这样的行，也不要自己一问一答。`,
        "</reply_boundary>",
    ].join("\n");
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// 状态栏、内心、代码和样式块里出现“名字：”是正常的，原样保留
const PROTECTED = /(```[\s\S]*?```|<style[\s\S]*?<\/style>|\[状态栏\][\s\S]*?\[\/状态栏\]|\[内心\][\s\S]*?\[\/内心\])/;

/** 线上聊天的兜底：从第一句冒充用户的话开始丢掉后面的正文 */
export function stripUserImpersonation(text: string, userName?: string, charName?: string): string {
    const names = ["用户", "User", "\\{\\{user\\}\\}"];
    const name = userName?.trim();
    if (name && !["我", "你"].includes(name) && name !== charName) names.push(escape(name));
    const any = names.join("|");
    const stamp = "(?:\\[\\d{4}-\\d\\d-\\d\\d[^\\]\\n]*\\]\\s*)?";
    // 必须带冒号才算，避免误伤 [照片:…] 这类指令
    const fake = new RegExp(`^[ \\t]*${stamp}(?:\\[(?:${any})\\]|【(?:${any})】|(?:${any}))[ \\t]*[:：]`, "im");
    const own = charName ? new RegExp(`^[ \\t]*${stamp}(?:\\[${escape(charName)}\\]|${escape(charName)})[ \\t]*[:：][ \\t]*`, "gm") : null;

    let cut = false, changed = false;
    const out = text.split(PROTECTED).map((part, i) => {
        if (i % 2) return part;
        if (cut) { changed = true; return ""; }
        const cleaned = own ? part.replace(own, "") : part;
        if (cleaned !== part) changed = true;
        const hit = fake.exec(cleaned);
        if (!hit) return cleaned;
        cut = changed = true;
        return cleaned.slice(0, hit.index);
    }).join("");
    return changed ? out.trim() : text;
}
