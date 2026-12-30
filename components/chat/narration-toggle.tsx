"use client";
import { useState } from "react";
import { isRichNarration, setRichNarration } from "@/lib/call-narration";

export function NarrationToggle() {
    const [rich, setRich] = useState(isRichNarration);
    return (
        <button type="button" className="call-tools-row" aria-pressed={rich}
            onClick={() => { setRichNarration(!rich); setRich(!rich); }}>
            <span>旁白详细程度</span><span>{rich ? "多" : "少"}（下次回复起）</span>
        </button>
    );
}
