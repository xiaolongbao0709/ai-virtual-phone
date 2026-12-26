// 上线通知与手机状态。用 localStorage：启动时就要同步读到上次在线时间
import { pushChatMessage, type ChatMessage } from "./chat-storage";
import { getInternalCapability } from "./internal-capability-storage";
import { resolveUserIdentity } from "./settings-storage";

const SEEN = "presence-last-seen", EVENT = "presence-online";
const MIN_AWAY = 5 * 60_000; // 离开不到 5 分钟不打扰

function beat() {
    const now = Date.now(), last = Number(localStorage.getItem(SEEN)) || now;
    if (now - last >= MIN_AWAY) {
        localStorage.setItem(EVENT, JSON.stringify({ at: now, away: now - last }));
        window.dispatchEvent(new Event(EVENT));
    }
    localStorage.setItem(SEEN, String(now));
}
if (typeof window !== "undefined") {
    beat();
    window.setInterval(() => { if (!document.hidden) beat(); }, 30_000);
    document.addEventListener("visibilitychange", () => { if (document.hidden) localStorage.setItem(SEEN, String(Date.now())); else beat(); });
}

export async function phoneStatus(): Promise<string> {
    const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number; charging: boolean }>; connection?: { type?: string } };
    // 不用 effectiveType：它是按网速估的档位（最高只到 4g），不是实际网络类型
    const net = ({ wifi: "Wi-Fi", cellular: "移动网络" } as Record<string, string>)[nav.connection?.type ?? ""];
    const battery = await nav.getBattery?.().catch(() => null);
    return [
        battery ? `手机电量 ${Math.round(battery.level * 100)}%${battery.charging ? "，充电中" : "，未充电"}` : "读不到电量",
        nav.onLine ? `网络已连接${net ? `（${net}）` : ""}` : "没有网络",
    ].join("；");
}

const duration = (ms: number) => {
    const min = Math.round(ms / 60_000), d = Math.floor(min / 1440), h = Math.floor(min % 1440 / 60);
    return `${d ? `${d}天` : ""}${h ? `${h}小时` : ""}${min % 60}分钟`;
};

/** 每次上线，每个聊天只提示一次；工具箱里停用「手机状态」即关闭 */
export async function presenceNotice(sessionId: string, characterId?: string): Promise<ChatMessage | null> {
    const capability = getInternalCapability("phone_status");
    const event = JSON.parse(localStorage.getItem(EVENT) || "null") as { at: number; away: number } | null;
    const key = `presence-told-${sessionId}`;
    if (!capability?.enabled || capability.mode === "off" || !event || Number(localStorage.getItem(key)) >= event.at) return null;
    localStorage.setItem(key, String(event.at)); // 先占位，避免重复触发
    const name = resolveUserIdentity(characterId)?.name || "用户";
    return pushChatMessage({ sessionId, role: "system", content: `${name}上线了，离开了${duration(event.away)}。${await phoneStatus()}` });
}
