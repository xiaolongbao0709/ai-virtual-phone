"use client";

import type { HoldToTalkHandle } from "./use-hold-to-talk";

export function TranscriptEditor({ hold }: { hold: HoldToTalkHandle }) {
    if (hold.draft === null) return null;
    return (
        <div className="absolute inset-x-3 top-1/3 z-[130] flex flex-col gap-2 rounded-2xl bg-black/85 p-3 text-white">
            <span className="text-sm">核对识别结果</span>
            <textarea value={hold.draft} onChange={(e) => hold.setDraft(e.target.value)} rows={4} className="rounded bg-white/10 p-2" />
            <div className="flex justify-end gap-3">
                <button type="button" onClick={hold.cancelDraft} className="px-4 py-2">丢弃</button>
                <button type="button" onClick={hold.sendDraft} className="rounded-lg bg-blue-600 px-4 py-2">发送</button>
            </div>
        </div>
    );
}
