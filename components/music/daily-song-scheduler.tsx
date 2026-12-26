"use client";

import { useEffect } from "react";
import { deliverDailySongs } from "@/lib/daily-song";
import { runDueInspections } from "@/lib/phone-inspect";
import { isKvHydrated } from "@/lib/kv-db";
import { isChatStorageHydrated } from "@/lib/chat-storage";

export function DailySongScheduler() {
    useEffect(() => {
        const check = () => { if (isKvHydrated() && isChatStorageHydrated()) { void deliverDailySongs(); void runDueInspections(); } };
        const first = window.setTimeout(check, 8000);
        const timer = window.setInterval(check, 60_000);
        return () => { window.clearTimeout(first); window.clearInterval(timer); };
    }, []);
    return null;
}
