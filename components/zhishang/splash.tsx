"use client";

import { useEffect, useState } from "react";
import { CHANGELOG } from "@/lib/changelog";

export function Splash({ onDone }: { onDone: () => void }) {
    const [leaving, setLeaving] = useState(false);
    useEffect(() => {
        if (!leaving) return;
        const timer = setTimeout(onDone, 800);
        return () => clearTimeout(timer);
    }, [leaving, onDone]);

    return (
        <div className={leaving ? "zs-splash fade-out" : "zs-splash"}>
            <div className="orbit-stage">
            <div className="orbit-ring orbit-ring-3"></div>
            <div className="orbit-ring orbit-ring-2">
            <div className="orbit-planet-hollow"></div>
            </div>
            <div className="orbit-ring orbit-ring-1">
            <div className="orbit-planet"></div>
            </div>
            <div className="orbit-crosshair"></div>
            </div>
            <div className="splash-top">
            <div>ORBITAL STUDIO · ARCHIVE</div>
            <div>V{CHANGELOG[0].version}</div>
            </div>
            <div className="splash-hero">
            <div className="splash-super">CELESTIAL LITERATURE &amp; TENSION</div>
            <div className="splash-title-row">
            <div className="splash-main-title">纸上风月</div>
            <div className="splash-title-en">PAPER &amp; MOON</div>
            </div>
            <div className="splash-quote">
            “ 当星轨交叠于虚构与现实的缝隙，每一行落墨皆是宿命的引力回响。”
            </div>
            </div>
            <div className="splash-bottom">
            <div className="splash-metrics">
            <div>LATITUDE: 45°N · CELESTIAL AXIS</div>
            <div>STATUS: ALL CODES INITIALIZED</div>
            </div>
            <button className="splash-enter-btn" onClick={() => setLeaving(true)}>
            <span>入局启卷</span>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 18 15 12 9 6"/></svg>
            </button>
            </div>
        </div>
    );
}
