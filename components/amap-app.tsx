"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { hydrateKvDb, kvGet, kvSet } from "@/lib/kv-db";
import { createEngine, hasKey, sdkLoaded, type MapConfig, type MapEngine, type Mode, type Plan, type Poi, type Provider } from "@/lib/map-providers";
import { loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "@/lib/settings-storage";
import { simpleLLMCallPreferStream } from "@/lib/simple-llm-stream";

const STORE = "amap-config";
const btn: CSSProperties = { padding: "8px 12px", borderRadius: 8, background: "#1677ff", color: "#fff", whiteSpace: "nowrap" };
const input: CSSProperties = { flex: 1, minWidth: 0, padding: "8px 10px", borderRadius: 8, border: "1px solid #8884", background: "transparent", color: "inherit" };

export function AmapApp({ onClose }: { onClose: () => void }) {
    const [config, setConfig] = useState<MapConfig | null>(null);
    const [active, setActive] = useState<MapConfig | null>(null); // 已保存、正在使用的配置
    const [editing, setEditing] = useState(false);
    const [word, setWord] = useState("");
    const [list, setList] = useState<Poi[]>([]);
    const [tip, setTip] = useState("");
    const box = useRef<HTMLDivElement>(null);
    const engine = useRef<MapEngine | null>(null);

    useEffect(() => {
        void hydrateKvDb().then(() => {
            let c: MapConfig = { provider: "amap", key: "", code: "", gkey: "" };
            try { c = { ...c, ...JSON.parse(kvGet(STORE) || "{}") }; } catch { /* 用空配置 */ }
            setConfig(c);
            setActive(c);
            setEditing(!hasKey(c));
        });
    }, []);

    const [from, setFrom] = useState("");
    const [to, setTo] = useState("");
    const [mode, setMode] = useState<Mode>("drive");
    const [who, setWho] = useState("");
    const [people, setPeople] = useState<Character[]>([]);
    const [plan, setPlan] = useState<(Plan & { title: string; say?: string }) | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => { void hydrateKvDb().then(() => setPeople(loadCharacters())); }, []);

    const run = (job: Promise<unknown>) => job.catch(e => setTip(e.message || "操作失败，请检查密钥和接口权限"));

    function locate() {
        if (!engine.current) return;
        setTip("定位中…");
        run(engine.current.locate().then(() => setTip("")));
    }

    useEffect(() => {
        if (!active || editing || !box.current) return;
        let dead = false;
        const el = document.createElement("div");
        el.style.height = "100%";
        box.current.appendChild(el);
        (window as any).gm_authFailure = () => setTip("谷歌密钥验证失败，请检查密钥、结算和域名限制");
        run(createEngine(el, active).then(made => {
            if (dead) return made.destroy();
            engine.current = made;
            locate();
        }));
        return () => { dead = true; engine.current?.destroy(); engine.current = null; el.remove(); };
    }, [active, editing]);

    function search() {
        if (!word.trim() || !engine.current) return;
        setTip("搜索中…");
        run(engine.current.search(word.trim()).then(pois => {
            setList(pois);
            setTip(pois.length ? "" : "没有找到相关地点");
        }));
    }

    // 让角色用自己的口吻讲解；路线数据只来自地图，不让模型编造
    async function narrate(c: Character, title: string, p: Plan) {
        const config = loadApiConfigs().find(a => a.id === resolveBinding(loadBindingConfig(), c.id, "sms").apiConfigId);
        if (!config) throw new Error(`${c.name}还没有绑定可用的 API`);
        const res = await simpleLLMCallPreferStream(config, [{ role: "user", content: `你扮演${c.name}。人设：${c.persona}\n对方请你帮忙规划路线。用你的口吻简短地讲给对方听，只能依据下面的地图数据，不要编造地点、线路、价格或时间。\n${title}\n${p.summary}\n${p.steps.slice(0, 30).join("\n")}` }], { label: c.name });
        if (!res.content?.trim()) throw new Error(res.error || "对方没有回复");
        return res.content.trim();
    }

    async function makePlan() {
        const map = engine.current;
        if (!map || busy) return;
        if (!to.trim()) return setTip("请填写目的地");
        setBusy(true);
        setPlan(null);
        setList([]);
        setTip("规划中…");
        await run((async () => {
            const find = async (name: string) => {
                const hit = (await map.search(name))[0];
                if (!hit) throw new Error(`没有找到“${name}”`);
                return hit;
            };
            const start = from.trim() ? await find(from.trim()) : null;
            const end = await find(to.trim());
            const p = await map.route(start, end, mode);
            const title = `${start?.name || "我的位置"} 到 ${end.name}（${{ drive: "驾车", transit: "公交", ride: "骑行", walk: "步行" }[mode]}）`;
            setPlan({ ...p, title });
            setTip("");
            const c = people.find(x => x.id === who);
            if (!c) return;
            setTip(`${c.name}正在看路线…`);
            const say = await narrate(c, title, p);
            setPlan({ ...p, title, say: `${c.name}：${say}` });
            setTip("");
        })());
        setBusy(false);
    }

    function apply(next: MapConfig) {
        kvSet(STORE, JSON.stringify(next));
        setConfig(next);
        setActive(next);
        setList([]);
        setTip("");
    }

    function switchTo(provider: Provider) {
        if (!active || provider === active.provider) return;
        const next = { ...active, provider };
        apply(next);
        setEditing(!hasKey(next));
    }

    function save() {
        const next = { ...config!, key: config!.key.trim(), code: config!.code.trim(), gkey: config!.gkey.trim() };
        if (!hasKey(next)) return setTip("请把密钥填完整");
        // SDK 加载后换密钥需要刷新
        const changed = sdkLoaded() && (next.key !== active!.key || next.code !== active!.code || next.gkey !== active!.gkey);
        apply(next);
        if (changed) return setTip("已保存，新密钥在刷新页面后生效");
        setEditing(false);
    }

    const field = (label: string, name: "key" | "code" | "gkey", type = "text") => (
        <label>{label}<input type={type} style={{ ...input, width: "100%" }} value={config![name]} onChange={e => setConfig({ ...config!, [name]: e.target.value })} /></label>
    );

    return (
        <div style={{ position: "absolute", inset: 0, zIndex: 50, display: "flex", flexDirection: "column", overflowY: "auto", background: "var(--c-bg, #fff)", color: "var(--c-text, #222)", paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", padding: 12 }}>
                <button onClick={onClose}>返回</button>
                <b>地图</b>
                <button onClick={() => { setTip(""); setEditing(v => !v); }}>{editing ? "看地图" : "密钥"}</button>
            </div>
            <div style={{ display: "flex", gap: 8, padding: "0 12px 8px" }}>
                {([["amap", "高德"], ["google", "谷歌"]] as const).map(([id, name]) => (
                    <button key={id} aria-pressed={active?.provider === id} style={{ ...btn, flex: 1, ...(active?.provider === id ? {} : { background: "#8882", color: "inherit" }) }} onClick={() => switchTo(id)}>{name}</button>
                ))}
            </div>
            {tip && <div role="status" style={{ padding: "0 12px 8px", fontSize: 13 }}>{tip}</div>}
            {editing && config ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: 12 }}>
                    {config.provider === "google" ? field("Google Maps API Key", "gkey", "password") : <>{field("Key", "key")}{field("安全密钥", "code", "password")}</>}
                    <button style={btn} onClick={save}>保存</button>
                    <p style={{ fontSize: 12, opacity: 0.7 }}>{config.provider === "google"
                        ? "在 Google Cloud Console 开通结算，启用 Maps JavaScript API、Places API (New) 和 Routes API，再创建密钥。"
                        : "在高德开放平台（console.amap.com）创建“Web端(JS API)”类型的 Key，会同时得到安全密钥。"}</p>
                </div>
            ) : (
                <>
                    <div style={{ display: "flex", gap: 8, padding: "0 12px 8px" }}>
                        <input style={input} placeholder="搜索地点" value={word} onChange={e => setWord(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) search(); }} />
                        <button style={btn} onClick={search}>搜索</button>
                        <button style={btn} onClick={locate}>定位</button>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: "0 12px 8px" }}>
                        <input style={input} aria-label="出发点" placeholder="出发点（不填就是我的位置）" value={from} onChange={e => setFrom(e.target.value)} />
                        <input style={input} aria-label="目的地" placeholder="目的地" value={to} onChange={e => setTo(e.target.value)} />
                        <div style={{ display: "flex", gap: 8 }}>
                            <select style={input} aria-label="出行方式" value={mode} onChange={e => setMode(e.target.value as Mode)}>
                                <option value="drive">驾车</option><option value="transit">公交</option><option value="ride">骑行</option><option value="walk">步行</option>
                            </select>
                            <select style={input} aria-label="请谁规划" value={who} onChange={e => setWho(e.target.value)}>
                                <option value="">只看路线</option>
                                {people.map(c => <option key={c.id} value={c.id}>请{c.name}规划</option>)}
                            </select>
                            <button style={{ ...btn, opacity: busy ? 0.5 : 1 }} disabled={busy} onClick={() => void makePlan()}>规划路线</button>
                        </div>
                    </div>
                    <div ref={box} style={{ flex: "1 0 200px" }} />
                    {plan && (
                        <div style={{ maxHeight: "30%", overflowY: "auto", padding: "8px 12px", fontSize: 14 }}>
                            <b>{plan.title}</b><div>{plan.summary}</div>
                            {plan.say && <p className="whitespace-pre-wrap">{plan.say}</p>}
                            <ol style={{ paddingLeft: 20, listStyle: "decimal" }}>{plan.steps.map((x, i) => <li key={i}>{x}</li>)}</ol>
                        </div>
                    )}
                    {list.length > 0 && (
                        <div style={{ maxHeight: "35%", overflowY: "auto" }}>
                            {list.map(p => (
                                <div key={p.id} style={{ display: "flex", gap: 8, alignItems: "center", padding: "8px 12px", borderBottom: "1px solid #8883" }}>
                                    <button style={{ flex: 1, textAlign: "left" }} onClick={() => engine.current?.show(p)}>{p.name}<br /><small style={{ opacity: 0.6 }}>{p.address}</small></button>
                                    <button style={btn} onClick={() => setFrom(p.name)}>从这出发</button>
                                    <button style={btn} onClick={() => setTo(p.name)}>去这里</button>
                                </div>
                            ))}
                        </div>
                    )}
                </>
            )}
        </div>
    );
}
