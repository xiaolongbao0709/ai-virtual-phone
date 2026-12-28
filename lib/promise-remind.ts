// 约定到点提醒：复用角色的定时唤醒
import { addChatContact, createOrGetSession } from "./chat-storage";
import { makePromiseWakeId, removeTimedWakeSchedule, saveTimedWakeSchedule, type TimedWakeSchedule } from "./timed-wake-storage";

/** 返回离线推送没约上的原因（本地提醒仍然有效） */
export async function setReminder(characterId: string, text: string, when: number): Promise<{ wakeId: string; offline?: string }> {
    addChatContact(characterId);
    const session = createOrGetSession(characterId);
    const now = Date.now();
    const schedule: TimedWakeSchedule = {
        id: makePromiseWakeId(session.id), sessionId: session.id, characterId, createdAt: now, fireAt: when,
        delayMinutes: Math.max(1, Math.round((when - now) / 60_000)), intent: `到约定的时间了：${text}`, source: "user",
    };
    saveTimedWakeSchedule(schedule);
    const { armTimedWakeBailout } = await import("./push-bailout-client");
    const armed = await armTimedWakeBailout(schedule);
    return { wakeId: schedule.id, offline: armed.ok ? undefined : armed.reason };
}

export function cancelReminder(wakeId: string) {
    removeTimedWakeSchedule(wakeId);
    void import("./push-bailout-client").then(m => m.cancelBailoutKey(`timedwake:${wakeId}`));
}
