// 网页版代操作：角色写 [手机:动作名]，网页调 MacroDroid 的 Webhook，手机上对应的宏去执行
import { kvGet, kvSet } from "./kv-db";

export type MacroAction = { name: string; id: string; note?: string };
export type MacroSetting = { url: string; sessionId: string; actions: MacroAction[]; auto?: boolean };

const KEY = "macrodroid-v1";
export function getMacro(): MacroSetting {
    try { return { url: "", sessionId: "", actions: [], ...JSON.parse(kvGet(KEY) || "{}") }; } catch { return { url: "", sessionId: "", actions: [] }; }
}
export const setMacro = (setting: MacroSetting) => kvSet(KEY, JSON.stringify(setting));

const LOG_KEY = "macrodroid-log";
export function getMacroLog(): string[] {
    try { return JSON.parse(kvGet(LOG_KEY) || "[]"); } catch { return []; }
}
export const clearMacroLog = () => kvSet(LOG_KEY, "[]");
// 只记动作名和结果，不记附带的文字
const log = (line: string) => kvSet(LOG_KEY, JSON.stringify([`${new Date().toLocaleString()}　${line}`, ...getMacroLog()].slice(0, 20)));

export const validMacroUrl = (url: string) => /^https:\/\/trigger\.macrodroid\.com\/[\w-]+\/?$/.test(url.trim());

/** 实际发送的完整网址，设置页也用它来核对 */
export function macroLink(url: string, id: string, text = ""): string {
    const query = text ? `?text=${encodeURIComponent(text)}` : "";
    return `${url.trim().replace(/\/$/, "")}/${encodeURIComponent(id)}${query}`;
}

/** 浏览器读不到回应（no-cors），只能确认请求发出去了 */
export async function fireMacro(url: string, id: string, text = ""): Promise<void> {
    if (!validMacroUrl(url)) throw new Error("Webhook 地址格式不对");
    await fetch(macroLink(url, id, text), { mode: "no-cors", cache: "no-store" });
}

const allowed = (s: MacroSetting, sessionId?: string) => !!sessionId && s.sessionId === sessionId && validMacroUrl(s.url) && s.actions.length > 0;

// 按顺序一步步发，中间等手机做完；某步发不出去就停下
let queue: Promise<void> = Promise.resolve();
type Step = { name: string; id: string; text: string };
function runSteps(url: string, steps: Step[], auto: boolean) {
    queue = queue.then(async () => {
        const list = steps.map(s => s.text ? `${s.name}：${s.text}` : s.name).join("\n");
        if (!auto && !window.confirm(`角色想操作你的手机：\n${list}\n\n允许吗？`)) return steps.forEach(s => log(`${s.name}　已拒绝`));
        for (const step of steps) {
            try { await fireMacro(url, step.id, step.text); }
            catch (e) { log(`${step.name}　发送失败`); throw e; }
            log(`${step.name}　已发出`);
            await new Promise(done => setTimeout(done, 2500));
        }
    }).catch(e => console.warn("[macrodroid]", e));
}

export function macroPrompt(sessionId?: string): string {
    const s = getMacro();
    return allowed(s, sessionId)
        ? `【手机动作】你可以触发对方手机上的这些动作：${s.actions.map(a => a.note ? `${a.name}（${a.note}）` : a.name).join("、")}。只在对方要求或明确同意时，单独一行写 [手机:动作名]，需要附带内容时写 [手机:动作名|内容]。动作名照抄。要连续操作就按顺序写多行（最多 5 步）。你看不到执行结果，不要声称已经成功。`
        : "";
}

export function takeMacroDirective(content: string, sessionId: string, createdAt: string): string {
    const s = getMacro();
    if (!allowed(s, sessionId)) return content;
    const calls: Step[] = [];
    const rest = content.replace(/\[手机[:：]\s*([^\]\n|｜]{1,40})(?:[|｜]([^\]\n]{0,200}))?\]/g, (_, name: string, text = "") => {
        const action = s.actions.find(a => a.name === name.trim());
        if (action) calls.push({ name: action.name, id: action.id, text: text.trim() });
        return "";
    });
    if (rest === content) return content;
    // 补进来的旧消息不触发；一条消息最多 5 步
    if (Date.now() - new Date(createdAt).getTime() < 5 * 60_000) {
        if (calls.length) setTimeout(() => runSteps(s.url, calls.slice(0, 5), !!s.auto), 0);
    }
    return rest.trim() || "（动了一下你的手机）";
}
