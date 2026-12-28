"use client";

// 心声的“备忘录打字”效果：拼音 → 上屏，打了又删的话先打出来再删掉。点一下直接看全文。
import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { pinyin } from "pinyin-pro";
import { splitBilingualText } from "@/lib/bilingual-text";
import { kvGet, kvSet } from "@/lib/kv-db";
import "./thought-note.css";

const SPEED_KEY = "thought-typing-speed-v1";
const DEFAULT_SPEED = 0.5; // 1 是原来的速度
const loadSpeed = () => Number(kvGet(SPEED_KEY)) || DEFAULT_SPEED;

export function ThoughtNoteBody({ text, drafts, children }: { text: string; drafts?: string[]; children: ReactNode }) {
    // HTML、代码块、双语内容逐字打会露出标记，直接显示
    const [plainOnly] = useState(() => /<[a-z!/]|```/i.test(text) || !!splitBilingualText(text)
        || window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    const [done, setDone] = useState(plainOnly);
    const [speed, setSpeed] = useState(loadSpeed);
    const speedRef = useRef(speed); // 打字中途拖动也立刻生效
    const [run, setRun] = useState(0); // 打完后调速度，重打一遍
    const [shown, setShown] = useState("");
    const [composing, setComposing] = useState("");
    const draftKey = JSON.stringify(drafts ?? []);

    useEffect(() => {
        if (done) return;
        let alive = true;
        const wait = (ms: number) => new Promise<boolean>(r => setTimeout(() => r(alive), ms / speedRef.current));
        const plain = text.replace(/\*\*|\*|~~/g, "");
        void (async () => {
            let out = "";
            const type = async (segment: string) => {
                for (const piece of segment.match(/[\u4e00-\u9fff]{1,2}|[\s\S]/gu) ?? []) {
                    if (/[\u4e00-\u9fff]/.test(piece)) {
                        const letters = pinyin(piece, { toneType: "none", type: "array" }).join("");
                        for (let i = 1; i <= letters.length; i++) {
                            setComposing(letters.slice(0, i));
                            if (!await wait(28)) return false;
                        }
                    }
                    out += piece;
                    setComposing("");
                    setShown(out);
                    if (!await wait(/[，。！？,.!?…\n]/.test(piece) ? 260 : 60)) return false;
                }
                return true;
            };
            setShown("");
            for (const draft of JSON.parse(draftKey) as string[]) {
                if (!await type(draft) || !await wait(700)) return;
                while (out) {
                    out = Array.from(out).slice(0, -1).join("");
                    setShown(out);
                    if (!await wait(45)) return;
                }
                if (!await wait(350)) return;
            }
            if (await type(plain)) setDone(true);
        })();
        return () => { alive = false; };
    }, [text, draftKey, done, run]);

    const changeSpeed = (value: number) => {
        speedRef.current = value;
        setSpeed(value);
        kvSet(SPEED_KEY, String(value));
    };
    const replay = () => {
        if (!done) return;
        setShown("");
        setComposing("");
        setDone(false);
        setRun(n => n + 1);
    };
    const stop = (e: SyntheticEvent) => e.stopPropagation(); // 拖滑块时不触发气泡长按、滑动引用

    return (
        <>
            {done ? <div className="chat-thought-body">{children}</div> : (
                <div className="chat-thought-body chat-notes-typing" role="button" tabIndex={0} title="点一下显示全文"
                    onClick={e => { e.stopPropagation(); setDone(true); }}
                    onKeyDown={e => { if (e.key === "Enter") setDone(true); }}>
                    {shown}<span className="chat-notes-pinyin">{composing}</span><span className="chat-notes-caret" />
                </div>
            )}
            {!plainOnly && (
                <label className="chat-notes-speed" onClick={stop} onPointerDown={stop} onTouchStart={stop} onTouchMove={stop} onTouchEnd={stop}>
                    <span>打字速度</span>
                    <input type="range" min={0.1} max={2} step={0.1} value={speed}
                        onChange={e => changeSpeed(Number(e.target.value))} onPointerUp={replay} onKeyUp={replay} />
                    <output>{speed.toFixed(1)}×</output>
                </label>
            )}
        </>
    );
}
