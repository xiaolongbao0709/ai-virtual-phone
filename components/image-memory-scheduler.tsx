"use client";

import { useEffect } from "react";
import { CHAT_MESSAGE_PUSHED_EVENT, loadChatSessions, type ChatMessage } from "@/lib/chat-storage";
import { describePhoto, isUserPhoto } from "@/lib/image-memory";

/** 挂在主界面：用户发出照片后立即在后台识图 */
export function ImageMemoryScheduler() {
    useEffect(() => {
        const onPushed = (event: Event) => {
            const message = (event as CustomEvent<{ message: ChatMessage }>).detail?.message;
            if (!message || !isUserPhoto(message)) return;
            const session = loadChatSessions().find(s => s.id === message.sessionId);
            const characterId = session?.isGroup ? session.participantIds?.[0] : session?.contactId;
            if (characterId) void describePhoto(message, characterId);
        };
        window.addEventListener(CHAT_MESSAGE_PUSHED_EVENT, onPushed);
        return () => window.removeEventListener(CHAT_MESSAGE_PUSHED_EVENT, onPushed);
    }, []);
    return null;
}
