/** 重试时用户填写的原因：只作用于这一次生成，不写入聊天记录。 */
export function buildRetryNote(reason: string, previousReplies: (string | undefined)[] = []): string | undefined {
    const why = reason.trim();
    if (!why) return undefined;
    const previous = previousReplies.map(text => text?.trim()).filter(Boolean).join("\n").slice(0, 2000);
    return [
        "（系统提示：用户对上一版回复不满意，要求重新生成。）",
        previous && `被放弃的上一版回复：\n<previous_reply>\n${previous}\n</previous_reply>`,
        `重试原因：${why}`,
        "请按这个原因调整后重新回复，保持原有人设和输出格式，不要提及本提示或上一版回复。",
    ].filter(Boolean).join("\n");
}

/** 把重试说明放到提示词末尾；若末尾是预设的 assistant 预填，则插在它前面。 */
export function appendRetryNote<T extends { role: string; content: unknown }>(messages: T[], note?: string, role: "system" | "user" = "system"): void {
    if (!note) return;
    const last = messages[messages.length - 1] as (T & { _debugMeta?: { _fromHistory?: boolean } }) | undefined;
    const isPrefill = last?.role === "assistant" && !last._debugMeta?._fromHistory;
    messages.splice(isPrefill ? messages.length - 1 : messages.length, 0, {
        role,
        content: note,
        _debugMeta: { marker: "retry_note" },
    } as unknown as T);
}
