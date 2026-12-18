import type { ChatOfflineTurn } from './chat-offline-storage';

export function offlineSearchText(value: string): string {
    return value.replace(/<(script|style|thinking|think|reasoning)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
        .replace(/<br\s*\/?\s*>|<\/(?:p|div|li|span)>/gi, '\n')
        .replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&amp;/gi, '&')
        .replace(/〔(?:\/?诗|行|节)〕/g, '\n').replace(/\s+/g, ' ').trim();
}

export function searchOfflineTurns(turns: ChatOfflineTurn[], query: string, limit = 100) {
    const needle = query.trim().toLowerCase();
    const results = [];
    if (!needle) return [];

    // loadChatOfflineTurns 已按时间升序排列，达到展示上限就停止扫描。
    for (let i = turns.length - 1; i >= 0 && results.length < limit; i--) {
        const turn = turns[i];
        for (const field of ["userContent", "assistantContent", "summary"] as const) {
            const text = offlineSearchText(turn[field]);
            const index = text.toLowerCase().indexOf(needle);
            if (index < 0) continue;
            const start = Math.max(0, index - 45);
            const end = Math.max(start + 220, index + needle.length);
            results.push({
                id: turn.id,
                createdAt: turn.createdAt,
                excerpt: (start ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : ""),
                summaryOnly: field === "summary",
            });
            break;
        }
    }
    return results;
}
