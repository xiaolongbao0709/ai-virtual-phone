// 聊天室日夜间：手动选择优先；选回和系统一致时清掉记录，恢复跟随系统
import { useSyncExternalStore } from "react";

const KEY = "chat-color-scheme";
const EVENT = "chat-color-scheme-updated";
export type ChatScheme = "light" | "dark";

const media = () => window.matchMedia("(prefers-color-scheme: dark)");
let memory: ChatScheme | null = null; // localStorage 不可用时本次仍然生效

function read(): ChatScheme {
    let saved: string | null = memory;
    try { saved = localStorage.getItem(KEY); } catch {}
    return saved === "light" || saved === "dark" ? saved : media().matches ? "dark" : "light";
}

export function toggleChatScheme() {
    const next: ChatScheme = read() === "dark" ? "light" : "dark";
    memory = next === (media().matches ? "dark" : "light") ? null : next;
    try {
        if (memory) localStorage.setItem(KEY, memory);
        else localStorage.removeItem(KEY);
    } catch {}
    window.dispatchEvent(new Event(EVENT));
}

function subscribe(onChange: () => void) {
    const query = media();
    query.addEventListener("change", onChange);
    window.addEventListener(EVENT, onChange);
    return () => {
        query.removeEventListener("change", onChange);
        window.removeEventListener(EVENT, onChange);
    };
}

export function useChatScheme(): ChatScheme {
    return useSyncExternalStore(subscribe, read, () => "light");
}
