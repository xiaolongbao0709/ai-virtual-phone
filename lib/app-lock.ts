// APK 里的应用锁机：原生部分在 android-lock/，这里是调用和角色绑定
import { kvGet, kvSet } from "./kv-db";
import { loadCharacters } from "./character-storage";
import { loadChatSessions, pushChatMessage } from "./chat-storage";
import { askCharacter, recentChat } from "./character-voice";
import { replyInChat } from "./companion";
import { markReleased } from "./lock-directive";
export type LockStatus = { enabled: boolean; packages: string[]; endsAt: number; attempts?: number; version?: number;
    source?: string; schedule?: LockSchedule; style?: LockStyle; history?: LockHistory[];
    mode?: string; pomodoro?: LockPomodoro; limits?: Record<string, number>; used?: Record<string, number>;
    running?: boolean; batteryOk?: boolean; seenPkg?: string; seenAt?: number; phone?: string };
export type LockPomodoro = { start: number; focus: number; rest: number; rounds: number; end: number };
export type LockSchedule = { enabled: boolean; start: number; end: number; days: number; sessionId: string };
export type LockStyle = { theme: string; textScale: number };
export type LockHistory = { start: number; end: number; attempts: number; completed: boolean; source: string };
export type LockLook = { name: string; avatar: string; lines: string[] };
export type InstalledApp = { pkg: string; label: string };

type AppLockPlugin = {
    status(): Promise<LockStatus>;
    listApps(): Promise<{ apps: InstalledApp[] }>;
    setPackages(options: { packages: string[] }): Promise<LockStatus>;
    start(options: { minutes: number } & LockLook): Promise<LockStatus>;
    preview(options: LockLook): Promise<void>;
    setSchedule(options: LockSchedule & LockLook): Promise<LockStatus>;
    setMode(options: { mode: string }): Promise<LockStatus>;
    startPomodoro(options: { focus: number; rest: number; rounds: number } & LockLook): Promise<LockStatus>;
    setLimit(options: { pkg: string; minutes: number }): Promise<LockStatus>;
    setStyle(options: LockStyle & { photo?: string }): Promise<LockStatus>;
    stop(): Promise<LockStatus>;
    openAccessibility(): Promise<void>;
    openAppDetails(): Promise<void>;
    openBattery(): Promise<void>;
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

/** 在绑定的私聊里插一条系统提示，并让打开着的聊天室立刻刷新 */
export function lockNotice(sessionId: string, content: string): void {
    if (!partner(sessionId)) return;
    pushChatMessage({ sessionId, role: "system", content });
    window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId } }));
}
const partnerName = (sessionId: string) => partner(sessionId)?.character.name ?? "TA";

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
                canvas.width = canvas.height = 720;
                const side = Math.min(image.width, image.height);
                canvas.getContext("2d")!.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 720, 720);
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

/** 聊天里开专注时顺便锁应用：和锁机页面走同一套记录，结束后角色照常回应 */
export async function startSupervisedLock(sessionId: string, minutes: number, task: string): Promise<void> {
    const lock = getAppLock();
    if (!lock) throw new Error("这个安装包没有锁机功能");
    const look = await partnerLook(sessionId);
    try { look.lines = await partnerLines(sessionId, minutes, task); }
    catch (e) { console.warn("[AppLock] 台词没写成，用默认的", e); }
    const next = await lock.start({ minutes, ...look });
    setLockRecord({ sessionId, minutes, endsAt: next.endsAt });
    lockNotice(sessionId, `🔒 ${partnerName(sessionId)} 开始监督专注，手机应用已锁定 ${minutes} 分钟`);
}

/** 权限开了、名单有内容、现在没在锁定或番茄钟里，才能开 */
export async function canStartLock(): Promise<boolean> {
    const status = await getAppLock()?.status();
    return Boolean(status?.enabled && (status.mode === "white" || status.packages.length > 0)
        && status.endsAt <= Date.now() && (status.pomodoro?.end ?? 0) <= Date.now());
}

/** 向角色求情，由 TA 决定放不放 */
export async function pleadWithPartner(record: LockRecord, reason: string, attempts: number): Promise<{ agreed: boolean; reply: string }> {
    const found = partner(record.sessionId);
    if (!found) throw new Error("找不到绑定的角色");
    const left = Math.max(1, Math.ceil((record.endsAt - Date.now()) / 60_000));
    lockNotice(record.sessionId, `🙏 向 ${found.character.name} 求情：${reason}`);
    const text = await askCharacter(found.character,
        "你正在监督对方专注，锁着 TA 的手机应用。TA 向你求情想提前解锁，按你的性格决定。第一行只写“同意”或“拒绝”，从第二行起写你要对 TA 说的话。如果理由涉及身体不适、危险或紧急情况，必须同意。",
        `原定 ${record.minutes} 分钟，还剩 ${left} 分钟，期间 TA 试图打开被锁应用 ${attempts} 次。TA 说：${reason}\n最近的聊天：\n${recentChat(found.character.id)}`);
    const [verdict, ...rest] = text.split("\n");
    const agreed = verdict.trim().startsWith("同意");
    const reply = rest.join("\n").trim() || (agreed ? "好吧，这次放过你。" : "不行。");
    lockNotice(record.sessionId, `${agreed ? "✅" : "⛔"} ${found.character.name} ${agreed ? "同意解锁" : "拒绝解锁"}：${reply}`);
    return { agreed, reply };
}

/** 锁定结束：先清记录避免重复，再让角色在私聊里回应 */
export async function finishLock(completed: boolean, attempts: number): Promise<void> {
    const record = getLockRecord();
    if (!record) return;
    setLockRecord(null);
    if (!completed) markReleased();
    lockNotice(record.sessionId, completed
        ? `🔓 锁定结束，原定 ${record.minutes} 分钟已完成，试图打开被锁应用 ${attempts} 次`
        : `🔓 已提前解锁（原定 ${record.minutes} 分钟），试图打开被锁应用 ${attempts} 次`);
    await replyInChat(record.sessionId,
        `（系统提示：你刚才应对方的请求锁住了 TA 的手机应用监督专注，原定 ${record.minutes} 分钟，${completed ? "TA 坚持到了时间结束" : "提前解锁了"}，期间 TA 试图打开被锁应用 ${attempts} 次。按你的性格在私聊里说几句，只说上面给出的事实。）`);
}

export function shrinkImage(src: string, maxSide: number): Promise<string> {
    return new Promise(resolve => {
        const image = new Image();
        image.onerror = () => resolve("");
        image.onload = () => {
            const ratio = Math.min(1, maxSide / Math.max(image.width, image.height));
            const canvas = document.createElement("canvas");
            canvas.width = Math.round(image.width * ratio);
            canvas.height = Math.round(image.height * ratio);
            canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL("image/jpeg", 0.82).split(",")[1] ?? "");
        };
        image.src = src;
    });
}

/** TA 在聊天里发起的锁机。权限没开、名单为空或已经在锁定时忽略 */
export async function startPartnerLock(sessionId: string, minutes: number): Promise<void> {
    const lock = getAppLock();
    if (!lock) return;
    const ready = async () => {
        const status = await lock.status();
        return status.enabled && (status.mode === "white" || status.packages.length > 0) && status.endsAt <= Date.now();
    };
    if (!await ready()) return;
    const look = await partnerLook(sessionId);
    try { look.lines = await partnerLines(sessionId, minutes, "你刚刚在聊天里决定锁住 TA"); }
    catch (e) { console.warn("[AppLock]", e); }
    if (!await ready()) return;
    const next = await lock.start({ minutes, ...look });
    setLockRecord({ sessionId, minutes, endsAt: next.endsAt });
    lockNotice(sessionId, `🔒 ${partnerName(sessionId)} 锁住了手机应用 ${minutes} 分钟`);
}

/** 定时锁机是原生自己开始的，结束后在这里补让角色回应 */
const REPORTED_KEY = "app-lock-reported-v1";
export async function reportScheduled(status: LockStatus): Promise<void> {
    const last = status.history?.at(-1);
    const sessionId = status.schedule?.sessionId;
    if (!last || !sessionId || last.source !== "schedule" || !last.completed || last.end <= Number(kvGet(REPORTED_KEY) || 0)) return;
    kvSet(REPORTED_KEY, String(last.end));
    // 太久以前的不再提起
    if (Date.now() - last.end > 12 * 3600_000) return;
    setLockRecord({ sessionId, minutes: Math.round((last.end - last.start) / 60_000), endsAt: last.end });
    await finishLock(true, last.attempts);
}
