"use client";

import { useEffect } from "react";
import { finishLock, getAppLock, getLockRecord } from "@/lib/app-lock";
import { isKvHydrated } from "@/lib/kv-db";
import { isChatStorageHydrated } from "@/lib/chat-storage";

/** 时间到了之后让绑定的角色回应 */
export function AppLockHost() {
    useEffect(() => {
        const check = async () => {
            const lock = getAppLock();
            if (!lock || document.hidden || !isKvHydrated() || !isChatStorageHydrated()) return;
            const record = getLockRecord();
            if (!record || Date.now() < record.endsAt) return;
            await finishLock(true, (await lock.status()).attempts ?? 0);
        };
        const run = () => void check().catch(e => console.warn("[AppLock]", e));
        const timer = window.setInterval(run, 5000);
        document.addEventListener("visibilitychange", run);
        return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", run); };
    }, []);
    return null;
}
