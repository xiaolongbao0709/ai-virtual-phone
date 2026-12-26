"use client";

import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { twitterDb as db } from "@/lib/twitter-db";
import { nudgeWorld } from "@/lib/twitter-agent-service";
import { PageHeader, useTw } from "./tw-ui";

export function LorePage() {
    const { world, back, run } = useTw();
    const [text, setText] = useState<string | null>(null);
    useEffect(() => { void db.worlds.get(world.id).then(w => setText(w?.lore ?? "")); }, [world.id]);
    return (
        <>
            <PageHeader onBack={back} title="世界观" sub={world.name} />
            <p className="tw-hint">写下时代背景、地点、规则和流行的话题。之后新生成的角色、推文和私信会按这里的设定来，已经发出的内容不会改。</p>
            <textarea className="tw-lore" aria-label="世界观设定" maxLength={2000} disabled={text === null} value={text ?? ""} placeholder="例如：近未来的海滨城市，人人都在讨论即将举行的灯会……" onChange={e => setText(e.target.value)} />
            <div className="tw-pad"><button type="button" className="tw-btn" disabled={text === null} onClick={() => void run(() => db.worlds.update(world.id, { lore: text!.trim() }), "世界观已保存")}>保存</button></div>
        </>
    );
}

/** 首页刷新：按钮或下拉，让世界里的人活动一轮 */
export function RefreshBar() {
    const { world, run } = useTw();
    const [busy, setBusy] = useState(false);
    const [note, setNote] = useState("");
    const bar = useRef<HTMLDivElement>(null);
    const lock = useRef(false);
    const refresh = async () => {
        if (lock.current) return;
        lock.current = true; setBusy(true); setNote("");
        await run(async () => {
            const r = await nudgeWorld(world);
            setNote(r.turn || r.executed ? "新动态会在半分钟左右陆续出现" : "这次没有新动态，可能今天的调用额度用完了");
        });
        lock.current = false; setBusy(false);
    };
    const latest = useRef(refresh);
    latest.current = refresh;
    useEffect(() => {
        let box = bar.current?.parentElement ?? null;
        while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
        if (!box) return;
        const scroller = box;
        let from: number | null = null;
        const start = (e: TouchEvent) => { from = scroller.scrollTop <= 0 ? e.touches[0].clientY : null; };
        const end = (e: TouchEvent) => { if (from !== null && scroller.scrollTop <= 0 && e.changedTouches[0].clientY - from > 90) void latest.current(); from = null; };
        scroller.addEventListener("touchstart", start, { passive: true });
        scroller.addEventListener("touchend", end, { passive: true });
        return () => { scroller.removeEventListener("touchstart", start); scroller.removeEventListener("touchend", end); };
    }, []);
    return (
        <div className="tw-refresh" ref={bar} aria-live="polite">
            <button type="button" disabled={busy} onClick={() => void refresh()}><RefreshCw size={16} className={busy ? "is-spinning" : ""} />{busy ? "正在刷新…" : "刷新推文"}</button>
            {note && <small>{note}</small>}
        </div>
    );
}
