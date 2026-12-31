// 聊天气泡的美化预设与颜色
import type { ChatPrefs } from "./chat-prefs";

type Palette = { me: string; meText: string; them: string; themText: string; darkThem?: string; darkThemText?: string };

const DARK = { darkThem: "#262629", darkThemText: "#f5f5f7" };

export const BUBBLE_PRESETS: { id: string; name: string; colors: Palette }[] = [
    { id: "classic", name: "经典", colors: { me: "#38acfc", meText: "#ffffff", them: "#e9e9eb", themText: "#000000", ...DARK } },
    // 颜色取自当前主题变量，深浅色由主题决定
    { id: "default", name: "跟随主题", colors: { me: "var(--c-bubble-self)", meText: "#ffffff", them: "var(--c-bubble-other)", themText: "var(--c-text-title)" } },
    { id: "wechat", name: "清新绿", colors: { me: "#95ec69", meText: "#111111", them: "#f1f1f1", themText: "#111111", ...DARK } },
    { id: "sakura", name: "樱花粉", colors: { me: "#ffb7ce", meText: "#4a1f2e", them: "#fff0f4", themText: "#4a1f2e", darkThem: "#3a272e", darkThemText: "#ffe3ec" } },
    { id: "lavender", name: "薰衣草", colors: { me: "#8e7cf0", meText: "#ffffff", them: "#eeebfb", themText: "#2a2346", darkThem: "#2b2840", darkThemText: "#e9e5ff" } },
    { id: "mint", name: "薄荷", colors: { me: "#8fdcc4", meText: "#0d3b30", them: "#eaf7f3", themText: "#143a31", darkThem: "#1f322d", darkThemText: "#dcf5ed" } },
    { id: "orange", name: "暖橘", colors: { me: "#ff9f5a", meText: "#3d1c05", them: "#fff1e6", themText: "#3d2414", darkThem: "#36291f", darkThemText: "#ffeadb" } },
    { id: "graphite", name: "石墨", colors: { me: "#3a3a3c", meText: "#ffffff", them: "#e5e5ea", themText: "#111111", darkThem: "#1c1c1e", darkThemText: "#f5f5f7" } },
];

// “捡手机”聊天室美化的默认气泡色（样式在 components/chat/chat-pickup.css）
const PICKUP_COLORS: Palette = { me: "#f7e96f", meText: "#111111", them: "#ffffff", themText: "#111111", darkThem: "#2c3038", darkThemText: "#f2f2f5" };

const IOS6_COLORS: Palette = { me: "#7dabe8", meText: "#111111", them: "#d5dde5", themText: "#111111", darkThem: "#3a404b", darkThemText: "#f2f2f5" };
const X_COLORS: Palette = { me: "#3d3d3d", meText: "#ffffff", them: "#f5f5f5", themText: "#0f1419", darkThem: "#202327", darkThemText: "#e7e9ea" };
/** 自带默认气泡色的聊天室美化 */
const skinColors = (skin?: string) => skin === "pickup" ? PICKUP_COLORS : skin === "ios6" ? IOS6_COLORS : skin === "x" ? X_COLORS : undefined;

const isHex = (v?: string): v is string => !!v && /^#[0-9a-f]{6}$/i.test(v);

/** 按底色亮度选黑字或白字，避免自选浅色时看不清 */
export function readableText(hex: string) {
    const [r, g, b] = [1, 3, 5].map(i => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45 ? "#111111" : "#ffffff";
}

/** 预设叠加自选颜色后的最终配色 */
export function resolvePalette(prefs: ChatPrefs): Palette {
    const chosen = BUBBLE_PRESETS.find(p => p.id === prefs.preset) || BUBBLE_PRESETS[0];
    const colors = { ...(chosen.id === "classic" && skinColors(prefs.skin) || chosen.colors) };
    if (isHex(prefs.meColor)) Object.assign(colors, { me: prefs.meColor, meText: readableText(prefs.meColor) });
    if (isHex(prefs.themColor)) {
        const text = readableText(prefs.themColor);
        Object.assign(colors, { them: prefs.themColor, themText: text, darkThem: prefs.themColor, darkThemText: text });
    }
    return colors;
}

/** 自选的字体颜色与时间戳颜色：独立于气泡色，对所有聊天室美化和深浅色都生效 */
function buildTextCss(prefs: ChatPrefs, root: string) {
    let css = "";
    for (const [role, color] of [["user", prefs.meTextColor], ["assistant", prefs.themTextColor]] as const) {
        if (!isHex(color)) continue;
        const bubble = `${root} .chat-msg-wrapper .chat-bubble-role-${role}:not(.chat-bubble-media)`;
        css += `${bubble}{color:${color} !important}`;
        css += `${bubble} .voice-msg-dur{color:inherit !important}`;
        // iOS6 的语音声波图标是用底色画的，一起跟随字体色
        css += `${root}.chat-ios6 .chat-msg-wrapper .chat-bubble-role-${role} .voice-msg-bubble::after,${root}.chat-ios6 .chat-msg-wrapper .chat-bubble-role-${role}.voice-msg-bubble::after{background:currentColor !important}`;
    }
    const time = prefs.timeColor;
    if (isHex(time)) {
        css += `${root} .page-body .chat-time-label{color:${time} !important}`;
        // iOS6 时间两侧的虚线
        css += `${root}.chat-ios6 .page-body .chat-time-label::before,${root}.chat-ios6 .page-body .chat-time-label::after{border-color:color-mix(in srgb,${time} 55%,transparent) !important}`;
    }
    return css;
}

/** 生成某个聊天室的气泡样式；没改过任何设置时返回空串 */
export function buildBubbleCss(prefs: ChatPrefs, scope: string) {
    return buildColorCss(prefs, scope) + buildTextCss(prefs, `${scope}.chat-classic`);
}

function buildColorCss(prefs: ChatPrefs, scope: string) {
    const opacity = Math.min(100, Math.max(30, Number(prefs.opacity ?? 100) || 100));
    const preset = prefs.preset || "classic";
    if (preset === "classic" && !skinColors(prefs.skin) && !prefs.meColor && !prefs.themColor && opacity === 100) return "";
    const c = resolvePalette(prefs);
    const root = `${scope}.chat-classic`;
    let css = `${root}{--cc-me:${c.me};--cc-me-text:${c.meText};--cc-them:${c.them};--cc-them-text:${c.themText}}`;
    if (c.darkThem) {
        const dark = `{--cc-them:${c.darkThem};--cc-them-text:${c.darkThemText}}`;
        // 系统深色（未手动选日间）或手动选了夜间
        css += `@media (prefers-color-scheme: dark){${root}:where(:not([data-scheme="light"]))${dark}}${root}:where([data-scheme="dark"])${dark}`;
    }
    if (opacity < 100) {
        // 只让底色变透明，文字保持清晰
        for (const [role, color] of [["user", "--cc-me"], ["assistant", "--cc-them"]]) {
            const bubble = `${root} .chat-msg-wrapper .chat-bubble-role-${role}:not(.chat-bubble-media)`;
            const tail = `${root} .chat-msg-wrapper[data-tail] .chat-bubble-role-${role}:not(.chat-bubble-media)::after`;
            css += `${bubble},${tail}{background:color-mix(in srgb,var(${color}) ${opacity}%,transparent)}`;
            // 尾巴有 11px 叠在气泡上，半透明时会叠出深色块，裁掉重叠部分
            css += `${tail}{clip-path:inset(11px 0 0 0)}`;
        }
    }
    // 微信皮肤有自己的默认色：只覆盖用户真正改过的那一侧，「经典」仍保持微信原色
    const wx = `${root}.chat-wechat`;
    const changed = preset !== "classic";
    if (changed || isHex(prefs.meColor)) css += `${wx}{--wx-me:${c.me};--wx-me-text:${c.meText}}`;
    if (changed || isHex(prefs.themColor)) {
        css += `${wx}{--wx-them-bubble:${c.them};--wx-them-text:${c.themText}}`;
        if (c.darkThem) {
            const dark = `{--wx-them-bubble:${c.darkThem};--wx-them-text:${c.darkThemText}}`;
            css += `@media (prefers-color-scheme: dark){${wx}:where(:not([data-scheme="light"]))${dark}}${wx}:where([data-scheme="dark"])${dark}`;
        }
    }
    // 简白同理：默认灰白，换了预设或自选颜色的那一侧才覆盖
    const paper = `${root}.chat-paper`;
    if (changed || isHex(prefs.meColor)) css += `${paper}{--paper-me:${c.me};--paper-me-text:${c.meText}}`;
    if (changed || isHex(prefs.themColor)) css += `${paper}{--paper-them:${c.them};--paper-them-text:${c.themText}}`;
    if (changed || isHex(prefs.themColor)) {
        // 夜间用预设的深色气泡；「跟随主题」没有深色配色，退回简白自己的深灰
        const dark = c.darkThem ? `{--paper-them:${c.darkThem};--paper-them-text:${c.darkThemText}}` : `{--paper-them:#1f1f21;--paper-them-text:#dcdcde}`;
        css += `@media (prefers-color-scheme: dark){${paper}:where(:not([data-scheme="light"]))${dark}}${paper}:where([data-scheme="dark"])${dark}`;
    }
    if (opacity < 100) {
        // 放在通用透明度规则之后，否则简白会被换成经典的蓝色
        for (const [role, color] of [["user", "--paper-me"], ["assistant", "--paper-them"]]) {
            css += `${paper} .chat-msg-wrapper .chat-bubble-role-${role}:not(.chat-bubble-media){background:color-mix(in srgb,var(${color}) ${opacity}%,transparent)}`;
        }
    }
    if (opacity < 100) {
        for (const [role, color] of [["user", "var(--wx-me)"], ["assistant", "var(--wx-them-bubble,var(--wx-them))"]]) {
            const bubble = `${wx} .chat-msg-wrapper .chat-bubble-role-${role}:not(.chat-bubble-media)`;
            // 裁掉尾巴压进气泡的 1px，半透明时不叠色
            css += `${bubble},${bubble}::after{background:color-mix(in srgb,${color} ${opacity}%,transparent)}${bubble}::after{clip-path:inset(0 0 0 1px)}`;
        }
    }
    // iOS16 默认黑白扁平，自带深浅色：和简白一样，只覆盖用户改过的那一侧
    const ios = `${root}.chat-ios16`;
    for (const [role, key, on] of [["user", "me", changed || isHex(prefs.meColor)], ["assistant", "them", changed || isHex(prefs.themColor)]] as const) {
        if (on) {
            css += `${ios}{--i16-${key}-bubble:${c[key]};--i16-${key}-text:${c[`${key}Text`]}}`;
            if (key === "them" && c.darkThem) {
                const dark = `{--i16-them-bubble:${c.darkThem};--i16-them-text:${c.darkThemText}}`;
                css += `@media (prefers-color-scheme: dark){${ios}:where(:not([data-scheme="light"]))${dark}}${ios}:where([data-scheme="dark"])${dark}`;
            }
        }
        if (opacity < 100) {
            const bubble = `${ios} .chat-msg-wrapper .chat-bubble-role-${role}:not(.chat-bubble-media)`;
            const tail = `${ios} .chat-msg-wrapper[data-tail] .chat-bubble-role-${role}:not(.chat-bubble-media)::after`;
            const fallback = key === "me" ? "var(--i16-green)" : "var(--i16-them)";
            css += `${bubble},${tail}{background:color-mix(in srgb,var(--i16-${key}-bubble,${fallback}) ${opacity}%,transparent)}`;
        }
    }
    return css;
}
