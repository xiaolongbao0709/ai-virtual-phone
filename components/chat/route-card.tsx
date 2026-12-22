"use client";

import { useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { hydrateKvDb, kvGet } from "@/lib/kv-db";
import { createEngine, hasKey, type MapConfig, type Mode, type RouteData } from "@/lib/map-providers";

export const MODE_NAME: Record<Mode, string> = { drive: "驾车", transit: "公交", ride: "骑行", walk: "步行" };
export const routeText = (r: RouteData) => `${r.from.name} 到 ${r.to.name}（${MODE_NAME[r.mode]}）。${r.summary}\n${r.steps.slice(0, 20).join("\n")}`;

const overlay: CSSProperties = { position: "fixed", inset: 0, zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", background: "#0008", padding: 16 };
const panel: CSSProperties = { width: "100%", maxWidth: 420, maxHeight: "85vh", overflowY: "auto", borderRadius: 16, padding: 16, display: "flex", flexDirection: "column", gap: 10, background: "var(--c-bg, #fff)", color: "var(--c-text, #222)" };
const field: CSSProperties = { padding: 10, borderRadius: 8, border: "1px solid #8884", background: "transparent", color: "inherit" };
const primary: CSSProperties = { padding: 10, borderRadius: 8, background: "#1677ff", color: "#fff", textAlign: "center" };

export function RouteModal({ onSend, onClose }: { onSend: (r: RouteData) => void; onClose: () => void }) {
    const [from, setFrom] = useState("");
    const [to, setTo] = useState("");
    const [mode, setMode] = useState<Mode>("drive");
    const [tip, setTip] = useState("");
    const [busy, setBusy] = useState(false);
    const box = useRef<HTMLDivElement>(null);
    const closed = useRef(false);

    async function send() {
        if (!to.trim()) return setTip("请填写目的地");
        setBusy(true);
        setTip("规划中…");
        closed.current = false;
        const el = document.createElement("div");
        el.style.cssText = "width:300px;height:300px";
        box.current!.appendChild(el);
        let engine: Awaited<ReturnType<typeof createEngine>> | null = null;
        try {
            await hydrateKvDb();
            const config: MapConfig = { provider: "amap", key: "", code: "", gkey: "", ...JSON.parse(kvGet("amap-config") || "{}") };
            if (!hasKey(config)) throw new Error("请先在桌面的“地图”里填写密钥");
            engine = await createEngine(el, config);
            const find = async (name: string) => {
                const hit = (await engine!.search(name))[0];
                if (!hit) throw new Error(`没有找到“${name}”`);
                return hit;
            };
            if (!from.trim()) await engine.locate();
            const start = from.trim() ? await find(from.trim()) : null;
            const plan = await engine.route(start, await find(to.trim()), mode);
            if (!closed.current) onSend(plan.data);
        } catch (e) {
            setTip((e as Error).message || "规划失败，请检查密钥");
            setBusy(false);
        } finally {
            engine?.destroy();
            el.remove();
        }
    }
    const close = () => { closed.current = true; onClose(); };

    return createPortal(
        <div style={overlay} onClick={close}>
            <div style={panel} onClick={e => e.stopPropagation()}>
                <b>请对方规划路线</b>
                <input style={field} aria-label="出发点" placeholder="出发点（不填就是我的位置）" value={from} onChange={e => setFrom(e.target.value)} />
                <input style={field} aria-label="目的地" placeholder="目的地" value={to} onChange={e => setTo(e.target.value)} />
                <select style={field} aria-label="出行方式" value={mode} onChange={e => setMode(e.target.value as Mode)}>
                    {Object.entries(MODE_NAME).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
                {tip && <small role="status">{tip}</small>}
                <button style={primary} disabled={busy} onClick={() => void send()}>发送</button>
                <div ref={box} aria-hidden style={{ position: "fixed", left: -9999, top: 0 }} />
            </div>
        </div>,
        document.body,
    );
}

function Sketch({ path }: { path: [number, number][] }) {
    if (path.length < 2) return null;
    const k = Math.cos((path[0][1] * Math.PI) / 180); // 经度按纬度收缩
    const pts = path.map(([x, y]) => [x * k, -y]);
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const minX = Math.min(...xs), minY = Math.min(...ys);
    const scale = 280 / Math.max(Math.max(...xs) - minX, Math.max(...ys) - minY, 1e-6);
    const ox = (300 - (Math.max(...xs) - minX) * scale) / 2, oy = (300 - (Math.max(...ys) - minY) * scale) / 2;
    const out = pts.map(([x, y]) => [ox + (x - minX) * scale, oy + (y - minY) * scale]);
    const [a, b] = [out[0], out[out.length - 1]];
    return (
        <svg viewBox="0 0 300 300" role="img" aria-label="路线示意图" style={{ width: "100%", flexShrink: 0, background: "#8881", borderRadius: 12 }}>
            <polyline points={out.map(p => p.join(",")).join(" ")} fill="none" stroke="#1677ff" strokeWidth={4} strokeLinejoin="round" />
            <circle cx={a[0]} cy={a[1]} r={7} fill="#16a34a" />
            <circle cx={b[0]} cy={b[1]} r={7} fill="#dc2626" />
        </svg>
    );
}

function navUrl({ provider, from, to, mode }: RouteData) {
    if (provider === "google") {
        const travel = { drive: "driving", transit: "transit", ride: "bicycling", walk: "walking" }[mode];
        return `https://www.google.com/maps/dir/?api=1&origin=${from.lat},${from.lng}&destination=${to.lat},${to.lng}&travelmode=${travel}`;
    }
    const point = (p: RouteData["from"]) => `${p.lng},${p.lat},${encodeURIComponent(p.name)}`;
    return `https://uri.amap.com/navigation?from=${point(from)}&to=${point(to)}&mode=${{ drive: "car", transit: "bus", ride: "ride", walk: "walk" }[mode]}&callnative=1`;
}

export function RouteBubble({ route }: { route: RouteData }) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button onClick={e => { e.stopPropagation(); setOpen(true); }} style={{ width: 220, textAlign: "left", borderRadius: 12, overflow: "hidden", border: "1px solid #8884", background: "var(--c-bg, #fff)", color: "var(--c-text, #222)" }}>
                <div style={{ background: "#1677ff", color: "#fff", padding: "8px 10px" }}>{MODE_NAME[route.mode]}路线</div>
                <div style={{ padding: "8px 10px" }}>{route.from.name} 到 {route.to.name}<small style={{ display: "block", opacity: 0.6 }}>{route.summary}</small></div>
            </button>
            {open && createPortal(
                <div style={overlay} onClick={e => { e.stopPropagation(); setOpen(false); }}>
                    <div style={panel} onClick={e => e.stopPropagation()}>
                        <b>{route.from.name} 到 {route.to.name}</b>
                        <Sketch path={route.path} />
                        <div>{route.summary}</div>
                        <ol style={{ paddingLeft: 20, listStyle: "decimal" }}>{route.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
                        <a style={primary} href={navUrl(route)} target="_blank" rel="noopener noreferrer">开始导航</a>
                        <button onClick={() => setOpen(false)}>关闭</button>
                    </div>
                </div>,
                document.body,
            )}
        </>
    );
}
