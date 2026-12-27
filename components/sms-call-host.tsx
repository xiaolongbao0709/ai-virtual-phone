"use client";

// 从短信拨出的通话挂在主界面上：缩小后回主屏幕或切到别的应用都不挂断
import { useEffect, useState } from "react";
import { VoiceCallScreen } from "@/components/chat/voice-call-screen";
import { VideoCallScreen } from "@/components/chat/video-call-screen";
import type { Character } from "@/lib/character-types";
import type { ChatSession } from "@/lib/chat-storage";

type SmsCall = { type: "voice" | "video"; session: ChatSession; character: Character };
const START = "sms-call-start";

export function startSmsCall(call: SmsCall) {
    window.dispatchEvent(new CustomEvent(START, { detail: call }));
}

export function SmsCallHost() {
    const [call, setCall] = useState<SmsCall | null>(null);
    const [minimized, setMinimized] = useState(false);

    useEffect(() => {
        const start = (e: Event) => {
            // 已经在通话中：回到当前通话，不另开一路
            setCall(prev => prev ?? (e as CustomEvent<SmsCall>).detail);
            setMinimized(false);
        };
        window.addEventListener(START, start);
        return () => window.removeEventListener(START, start);
    }, []);

    if (!call) return null;
    const Screen = call.type === "video" ? VideoCallScreen : VoiceCallScreen;
    return (
        <Screen session={call.session} character={call.character} minimized={minimized}
            onMinimize={() => setMinimized(true)} onRestore={() => setMinimized(false)}
            onEnd={() => setCall(null)} />
    );
}
