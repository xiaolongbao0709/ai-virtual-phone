// APK 里的应用锁机：原生部分在 android-lock/，这里是调用和角色绑定
import { kvGet, kvSet } from "./kv-db";
import { loadCharacters } from "./character-storage";
import { loadChatSessions } from "./chat-storage";
import { askCharacter, recentChat } from "./character-voice";
import { replyInChat } from "./companion";
export type LockStatus = { enabled: boolean; packages: string[]; endsAt: number; attempts?: number; version?: number };
export type LockLook = { name: string; avatar: string; lines: string[] };
export type InstalledApp = { pkg: string; label: string };

type AppLockPlugin = {
    status(): Promise<LockStatus>;
    listApps(): Promise<{ apps: InstalledApp[] }>;
    setPackages(options: { packages: string[] }): Promise<LockStatus>;
    start(options: { minutes: number } & LockLook): Promise<LockStatus>;
    preview(options: LockLook): Promise<void>;
    stop(): Promise<LockStatus>;
    openAccessibility(): Promise<void>;
    openAppDetails(): Promise<void>;
};

type CapacitorWindow = Window & {
    Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { AppLock?: AppLockPlugin } };
};

const capacitor = () => typeof window === "undefined" ? undefined : (window as CapacitorWindow).Capacitor;

export const isNativeApk = () => capacitor()?.isNativePlatform?.() === true;
export const getAppLock = () => capacitor()?.Plugins?.AppLock ?? null;

// ── 角色绑定 ──
export const lockPartners = () => {
    const characters = loadCharacters();
    return loadChatSessions().flatMap(session => {
        const character = characters.find(c => c.id === session.contactId);
        return character ? [{ sessionId: session.id, character }] : [];
    });
};
const partner = (sessionId: string) => lockPartners().find(p => p.sessionId === sessionId);

const BOUND_KEY = "app-lock-partner-v1";
export const getBoundSession = () => kvGet(BOUND_KEY) || "";
export const setBoundSession = (sessionId: string) => kvSet(BOUND_KEY, sessionId);

/** 正在进行、结束后需要角色回应的一次锁定 */
export type LockRecord = { sessionId: string; minutes: number; endsAt: number };
const RECORD_KEY = "app-lock-record-v1";
export const getLockRecord = (): LockRecord | null => JSON.parse(kvGet(RECORD_KEY) || "null");
export const setLockRecord = (record: LockRecord | null) => kvSet(RECORD_KEY, JSON.stringify(record));

// 头像缩成小图传给原生锁屏；跨域图片读不出来时就不显示头像
function shrinkAvatar(src: string | null): Promise<string> {
    if (!src) return Promise.resolve("");
    return new Promise(resolve => {
        const image = new Image();
        image.crossOrigin = "anonymous";
        image.onerror = () => resolve("");
        image.onload = () => {
            try {
                const canvas = document.createElement("canvas");
                canvas.width = canvas.height = 256;
                const side = Math.min(image.width, image.height);
                canvas.getContext("2d")!.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 256, 256);
                resolve(canvas.toDataURL("image/jpeg", 0.85).split(",")[1]);
            } catch { resolve(""); }
        };
        image.src = src;
    });
}

export async function partnerLook(sessionId: string): Promise<LockLook> {
    const found = partner(sessionId);
    if (!found) return { name: "", avatar: "", lines: [] };
    return { name: found.character.name, avatar: await shrinkAvatar(found.character.avatar), lines: [] };
}

/** 让角色提前写好锁屏台词（锁屏时网页在后台，没法现场生成） */
export async function partnerLines(sessionId: string, minutes: number, task: string): Promise<string[]> {
    const found = partner(sessionId);
    if (!found) return [];
    const text = await askCharacter(found.character,
        "对方请你监督 TA 专注，你要锁住 TA 的手机应用。写 6 句 TA 偷偷打开被锁应用时你会说的话，符合你的性格和你们的关系，可以一次比一次更有情绪。一行一句，每句 40 字以内，不要编号、引号和动作描写。",
        `锁定 ${minutes} 分钟。TA 要做的事：${task || "没说"}\n最近的聊天：\n${recentChat(found.character.id)}`);
    return text.split("\n").map(l => l.trim()).filter(Boolean).slice(0, 6);
}

/** 向角色求情，由 TA 决定放不放 */
export async function pleadWithPartner(record: LockRecord, reason: string, attempts: number): Promise<{ agreed: boolean; reply: string }> {
    const found = partner(record.sessionId);
    if (!found) throw new Error("找不到绑定的角色");
    const left = Math.max(1, Math.ceil((record.endsAt - Date.now()) / 60_000));
    const text = await askCharacter(found.character,
        "你正在监督对方专注，锁着 TA 的手机应用。TA 向你求情想提前解锁，按你的性格决定。第一行只写“同意”或“拒绝”，从第二行起写你要对 TA 说的话。如果理由涉及身体不适、危险或紧急情况，必须同意。",
        `原定 ${record.minutes} 分钟，还剩 ${left} 分钟，期间 TA 试图打开被锁应用 ${attempts} 次。TA 说：${reason}\n最近的聊天：\n${recentChat(found.character.id)}`);
    const [verdict, ...rest] = text.split("\n");
    const agreed = verdict.trim().startsWith("同意");
    return { agreed, reply: rest.join("\n").trim() || (agreed ? "好吧，这次放过你。" : "不行。") };
}

/** 锁定结束：先清记录避免重复，再让角色在私聊里回应 */
export async function finishLock(completed: boolean, attempts: number): Promise<void> {
    const record = getLockRecord();
    if (!record) return;
    setLockRecord(null);
    await replyInChat(record.sessionId,
        `（系统提示：你刚才应对方的请求锁住了 TA 的手机应用监督专注，原定 ${record.minutes} 分钟，${completed ? "TA 坚持到了时间结束" : "提前解锁了"}，期间 TA 试图打开被锁应用 ${attempts} 次。按你的性格在私聊里说几句，只说上面给出的事实。）`);
}
