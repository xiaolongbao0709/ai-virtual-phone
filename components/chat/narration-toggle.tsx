"use client";
import { useState } from "react";
import { isRichNarration, setRichNarration } from "@/lib/call-narration";

export function NarrationToggle() {
    const [rich, setRich] = useState(isRichNarration);
    return (
        <button type="button" aria-pressed={rich} title="下一次回复起生效"
            onClick={() => { setRichNarration(!rich); setRich(!rich); }}
            style={{ position: "absolute", top: "max(var(--phone-titlebar-safe-top, 48px), env(safe-area-inset-top, 0px))", right: 14, zIndex: 40, height: 34, padding: "0 12px", borderRadius: 17, background: "rgba(0,0,0,.35)", color: "#fff", fontSize: 12 }}>
            旁白{rich ? "多" : "少"}
        </button>
    );
}
