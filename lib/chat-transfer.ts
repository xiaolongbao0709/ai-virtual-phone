import { loadChatMessages, upsertImportedChatMessage, type ChatMessage } from "./chat-storage";

export function exportChat(sessionId: string) {
    const data = JSON.stringify({ schema: "float_chat", version: 1, messages: loadChatMessages(sessionId) });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([data], { type: "application/json" }));
    a.download = `聊天记录-${new Date().toLocaleDateString("sv-SE")}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** 追加导入到当前会话；同一文件重复导入不会产生重复消息 */
export async function importChat(sessionId: string, file: File): Promise<number> {
    const data = JSON.parse(await file.text());
    if (data?.schema !== "float_chat" || !Array.isArray(data.messages)) throw new Error("不是本应用导出的聊天记录文件");
    let count = 0;
    for (const m of data.messages as ChatMessage[]) {
        if (!m || typeof m.content !== "string" || !["user", "assistant", "system"].includes(m.role)) continue;
        const id = m.sessionId === sessionId ? m.id : `imp_${sessionId}_${m.id}`;
        if (upsertImportedChatMessage({ ...m, id, sessionId }).inserted) count++;
    }
    return count;
}
