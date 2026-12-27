"use client";

import { useEffect } from "react";
import { finishLock, getAppLock, getLockRecord, reportScheduled, startPartnerLock } from "@/lib/app-lock";
import { LOCK_REQUEST_EVENT } from "@/lib/lock-directive";
import { isKvHydrated } from "@/lib/kv-db";
import { isChatStorageHydrated } from "@/lib/chat-storage";

/** 锁定结束后让角色回应；处理 TA 在聊天里发起的锁机 */
export function AppLockHost() {
    useEffect(() => {
        const check = async () => {
            const lock = getAppLock();
            if (!lock || document.hidden || !isKvHydrated() || !isChatStorageHydrated()) return;
            const record = getLockRecord();
            if (record && Date.now() >= record.endsAt) await finishLock(true, (await lock.status()).attempts ?? 0);
            else if (!record) await reportScheduled(await lock.status());
        };
        const warn = (e: unknown) => console.warn("[AppLock]", e);
        const run = () => void check().catch(warn);
        const request = (e: Event) => {
            const { sessionId, minutes } = (e as CustomEvent<{ sessionId: string; minutes: number }>).detail;
            void startPartnerLock(sessionId, minutes).catch(warn);
        };
        const timer = window.setInterval(run, 15000);
        document.addEventListener("visibilitychange", run);
        window.addEventListener(LOCK_REQUEST_EVENT, request);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", run);
            window.removeEventListener(LOCK_REQUEST_EVENT, request);
        };
    }, []);
    return null;
}
