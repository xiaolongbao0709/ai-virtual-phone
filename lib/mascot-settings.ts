import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { MASCOT_PERSONA } from "./mascot-prompts";

export const MASCOT_SETTINGS_KEY = "ai_phone_mascot_settings_v1";
export const DEFAULT_MASCOT_DISPLAY_NAME = "AI助手";
export const DEFAULT_MASCOT_AVATAR = "/mascot.png";

export type MascotSettings = {
    nickname: string;
    avatarImage?: string;
    personaPrompt: string;
    chatEnabled: boolean;
    chatBackgroundImage?: string;
    chatCustomCSS?: string;
};

export const DEFAULT_MASCOT_SETTINGS: MascotSettings = {
    nickname: DEFAULT_MASCOT_DISPLAY_NAME,
    avatarImage: DEFAULT_MASCOT_AVATAR,
    personaPrompt: MASCOT_PERSONA,
    chatEnabled: true,
    chatBackgroundImage: "",
    chatCustomCSS: "",
};

registerKvMigration(MASCOT_SETTINGS_KEY);

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedSettings: MascotSettings = DEFAULT_MASCOT_SETTINGS;

function normalizeMascotSettings(raw: unknown): MascotSettings {
    const src = (raw && typeof raw === "object") ? raw as Partial<MascotSettings> : {};
    const nickname = typeof src.nickname === "string" && src.nickname.trim()
        ? src.nickname.trim()
        : DEFAULT_MASCOT_DISPLAY_NAME;
    const personaPrompt = typeof src.personaPrompt === "string" && src.personaPrompt.trim()
        ? src.personaPrompt
        : MASCOT_PERSONA;
    return {
        ...DEFAULT_MASCOT_SETTINGS,
        ...src,
        nickname,
        personaPrompt,
        chatEnabled: src.chatEnabled !== false,
        avatarImage: typeof src.avatarImage === "string" && src.avatarImage.trim() ? src.avatarImage : DEFAULT_MASCOT_AVATAR,
        chatBackgroundImage: typeof src.chatBackgroundImage === "string" ? src.chatBackgroundImage : "",
        chatCustomCSS: typeof src.chatCustomCSS === "string" ? src.chatCustomCSS : "",
    };
}

export function loadMascotSettings(): MascotSettings {
    if (typeof window === "undefined") return DEFAULT_MASCOT_SETTINGS;
    const raw = kvGet(MASCOT_SETTINGS_KEY);
    if (raw === cachedRaw) return cachedSettings;
    cachedRaw = raw;
    if (!raw) {
        cachedSettings = DEFAULT_MASCOT_SETTINGS;
        return cachedSettings;
    }
    try {
        cachedSettings = normalizeMascotSettings(JSON.parse(raw));
    } catch {
        cachedSettings = DEFAULT_MASCOT_SETTINGS;
    }
    return cachedSettings;
}

// 绑定角色后桌宠用 TA 的名字、头像和人设；单独存放，不覆盖原来的设置，解绑即恢复
export type MascotIdentity = { name: string; avatar: string; persona: string; greeting?: string };
const IDENTITY_KEY = "pet-identity-v1";

function loadIdentity(): MascotIdentity | null {
    if (typeof window === "undefined") return null;
    try { return JSON.parse(kvGet(IDENTITY_KEY) || "null"); } catch { return null; }
}

export function setMascotIdentity(identity: MascotIdentity | null): void {
    const raw = JSON.stringify(identity);
    if (raw === (kvGet(IDENTITY_KEY) || "null")) return;
    kvSet(IDENTITY_KEY, raw);
    for (const listener of listeners) listener();
}

let seenSettings: MascotSettings | undefined;
let seenIdentity: string | null | undefined;
let snapshot: MascotSettings = DEFAULT_MASCOT_SETTINGS;

export function getMascotSettingsSnapshot(): MascotSettings {
    const settings = loadMascotSettings();
    const raw = typeof window === "undefined" ? null : kvGet(IDENTITY_KEY);
    // useSyncExternalStore 要求没变化时返回同一个对象
    if (settings === seenSettings && raw === seenIdentity) return snapshot;
    seenSettings = settings;
    seenIdentity = raw;
    const identity = loadIdentity();
    snapshot = identity ? { ...settings, nickname: identity.name, avatarImage: identity.avatar || settings.avatarImage } : settings;
    return snapshot;
}

export function subscribeMascotSettings(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function saveMascotSettings(settings: MascotSettings): MascotSettings {
    const normalized = normalizeMascotSettings(settings);
    cachedSettings = normalized;
    cachedRaw = JSON.stringify(normalized);
    if (typeof window !== "undefined") {
        kvSet(MASCOT_SETTINGS_KEY, cachedRaw);
        window.dispatchEvent(new CustomEvent("mascot-settings-updated", { detail: normalized }));
    }
    for (const listener of listeners) listener();
    return normalized;
}

export function updateMascotSettings(updates: Partial<MascotSettings>): MascotSettings {
    return saveMascotSettings({ ...loadMascotSettings(), ...updates });
}

export function getMascotPersonaPrompt(): string {
    const settings = loadMascotSettings();
    const base = settings.personaPrompt.trim() || MASCOT_PERSONA;
    const identity = loadIdentity();
    if (!identity) return base;
    // 默认人设里“小卷”那几段整段去掉，只留环境和能力说明，免得两套性格打架
    const start = base.indexOf("你所在的环境");
    const rules = base.startsWith(MASCOT_PERSONA.slice(0, 20)) && start > 0 ? base.slice(start) : base;
    return `【身份】你现在是「${identity.name}」，以桌宠的样子陪在对方身边。名字、性格、说话方式一律以本段为准。每一句回复（包括闲聊、汇报操作结果、拒绝和道歉）都用「${identity.name}」本人的口吻，不要用通用助手腔。\n${identity.persona}\n\n【能力与做事规则】下面只说明你能帮忙做什么，其中的名字和性格设定作废。\n${rules}`;
}

/** 绑定角色时返回 TA 写的开场白（还没写好是空字符串）；没绑定返回 null */
export function getBoundGreeting(): string | null {
    const identity = loadIdentity();
    return identity ? identity.greeting || "" : null;
}

export async function resolveMascotImageRef(ref: string | undefined, fallback = DEFAULT_MASCOT_AVATAR): Promise<string> {
    const value = (ref || "").trim();
    if (!value) return fallback;
    if (
        value.startsWith("/")
        || value.startsWith("data:")
        || value.startsWith("http://")
        || value.startsWith("https://")
        || value.startsWith("blob:")
    ) {
        return value;
    }
    try {
        const { getChatImageFromIndexedDB } = await import("./chat-asset-storage");
        return await getChatImageFromIndexedDB(value) || fallback;
    } catch {
        return fallback;
    }
}
