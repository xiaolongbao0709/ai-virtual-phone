"use client";

import { useSyncExternalStore } from "react";
import { cancelSleepTimer, getSleepTimer, startSleepTimer, subscribeSleepTimer } from "@/lib/sleep-timer";

export function SleepButtons({ characterId }: { characterId: string }) {
    const sleep = useSyncExternalStore(subscribeSleepTimer, getSleepTimer, () => null);
    const mine = sleep?.characterId === characterId ? sleep : null;
    return (
        <div className="flex items-center gap-2 py-1">
            <span>睡前</span>
            {[15, 30].map(minutes => (
                <button key={minutes} type="button" aria-pressed={mine?.minutes === minutes}
                    className={`rounded-full border border-current px-2 py-0.5 ${mine?.minutes === minutes ? "font-bold" : "opacity-60"}`}
                    onClick={() => mine?.minutes === minutes ? cancelSleepTimer() : startSleepTimer(characterId, minutes)}>
                    {minutes} 分钟
                </button>
            ))}
            {mine && <span className="opacity-60">{new Date(mine.endsAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })} 停</span>}
        </div>
    );
}
