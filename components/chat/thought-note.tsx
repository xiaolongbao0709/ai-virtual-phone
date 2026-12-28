"use client";

// 心声的“备忘录打字”效果：拼音 → 上屏，打了又删的话先打出来再删掉。点一下直接看全文。
import { useEffect, useState, type ReactNode } from "react";
import { pinyin } from "pinyin-pro";
import { splitBilingualText } from "@/lib/bilingual-text";
import "./thought-note.css";

export function ThoughtNoteBody({ text, drafts, children }: { text: string; drafts?: string[]; children: ReactNode }) {
    // HTML、代码块、双语内容逐字打会露出标记，直接显示
    const [done, setDone] = useState(() => /<[a-z!/]|```/i.test(text) || !!splitBilingualText(text)
        || window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    const [shown, setShown] = useState("");
    const [composing, setComposing] = useState("");
    const draftKey = JSON.stringify(drafts ?? []);

    useEffect(() => {
        if (done) return;
        let alive = true;
        const wait = (ms: number) => new Promise<boolean>(r => setTimeout(() => r(alive), ms));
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
    }, [text, draftKey, done]);

    if (done) return <div className="chat-thought-body">{children}</div>;
    return (
        <div className="chat-thought-body chat-notes-typing" role="button" tabIndex={0} title="点一下显示全文"
            onClick={e => { e.stopPropagation(); setDone(true); }}
            onKeyDown={e => { if (e.key === "Enter") setDone(true); }}>
            {shown}<span className="chat-notes-pinyin">{composing}</span><span className="chat-notes-caret" />
        </div>
    );
}
