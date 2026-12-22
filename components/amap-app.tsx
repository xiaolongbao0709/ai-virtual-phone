"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUpDown, ChevronLeft, LocateFixed, Search, Settings2, X } from "lucide-react";
import { hydrateKvDb, kvGet, kvSet } from "@/lib/kv-db";
import { createEngine, hasKey, sdkLoaded, type MapConfig, type MapEngine, type Mode, type Plan, type Poi, type Provider } from "@/lib/map-providers";
import { loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "@/lib/settings-storage";
import { simpleLLMCallPreferStream } from "@/lib/simple-llm-stream";

const STORE = "amap-config";
const CSS = `
.am{position:absolute;inset:0;z-index:50;display:flex;flex-direction:column;background:var(--c-bg,#fff);color:var(--c-text,#222);padding-bottom:env(safe-area-inset-bottom)}
.am button,.am input,.am select{font:inherit;font-size:14px;min-height:40px;border-radius:12px}
.am button{cursor:pointer;white-space:nowrap}.am button:disabled{opacity:.45}
.am input,.am select{min-width:0;width:100%;padding:0 12px;border:0;background:#8881;color:inherit}
.am-head{display:flex;align-items:center;justify-content:space-between;height:var(--page-header-content-height,42px);margin-top:var(--page-header-safe-top,48px);padding:0 8px;flex-shrink:0}
.am .am-icon{width:44px;height:44px;flex-shrink:0;display:grid;place-items:center}
.am .am-main{padding:0 16px;background:#1677ff;color:#fff;font-weight:600}
.am .am-chip{padding:0 12px;background:#8882}.am .am-chip[aria-pressed=true]{background:#1677ff;color:#fff}
.am-row{display:flex;gap:8px;align-items:center}
.am-map{position:relative;flex:1;min-height:180px}
.am-float{position:absolute;z-index:5;background:var(--c-bg,#fff);border-radius:14px;box-shadow:0 2px 12px #0003}
.am{--lg:color-mix(in srgb,var(--c-bg,#fff) 70%,transparent)}
.am-head .am-icon,.am-head b,.am .am-float,.am input,.am select,.am .am-sheet{background:var(--lg);border:1px solid #8883;box-shadow:0 7px 24px rgba(53,61,73,.12);backdrop-filter:blur(20px) saturate(180%);-webkit-backdrop-filter:blur(20px) saturate(180%)}
.am-head .am-icon{border-radius:50%}.am-head b{padding:8px 16px;border-radius:999px}
.am .am-float input{border:0;box-shadow:none}.am input,.am select,.am .am-float,.am .am-main,.am .am-chip{border-radius:999px}
.am .am-main,.am .am-chip[aria-pressed=true]{background:#38acfc}
.am-sheet{max-height:52%;overflow-y:auto;padding:12px;border-radius:18px 18px 0 0;box-shadow:0 -2px 12px #0002;display:flex;flex-direction:column;gap:8px;flex-shrink:0}
`;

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

    // 返回：先退出密钥页或收起结果，最后才关闭应用
    function back() {
        setTip("");
        if (editing && active && hasKey(active)) { setConfig(active); return setEditing(false); }
        if (!editing && (list.length || plan)) { setList([]); return setPlan(null); }
        onClose();
    }

    const field = (label: string, name: "key" | "code" | "gkey", type = "text") => (
        <label>{label}<input type={type} value={config![name]} onChange={e => setConfig({ ...config!, [name]: e.target.value })} /></label>
    );

    return (
        <div className="am">
            <style>{CSS}</style>
            <div className="am-head">
                <button type="button" className="am-icon" aria-label="返回" onClick={back}><ChevronLeft size={24} /></button>
                <b>{editing ? "地图密钥" : "地图"}</b>
                <button type="button" className="am-icon" aria-label={editing ? "看地图" : "密钥设置"} onClick={() => { setTip(""); setEditing(v => !v); }}>{editing ? <X size={20} /> : <Settings2 size={20} />}</button>
            </div>
            {tip && <div role="status" style={{ padding: "6px 16px", fontSize: 13 }}>{tip}</div>}
            {editing && config ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: 16, overflowY: "auto" }}>
                    <div className="am-row">
                        {([["amap", "高德"], ["google", "谷歌"]] as const).map(([id, name]) => (
                            <button type="button" key={id} className="am-chip" style={{ flex: 1 }} aria-pressed={active?.provider === id} onClick={() => switchTo(id)}>{name}</button>
                        ))}
                    </div>
                    {config.provider === "google" ? field("Google Maps API Key", "gkey", "password") : <>{field("Key", "key")}{field("安全密钥", "code", "password")}</>}
                    <button type="button" className="am-main" onClick={save}>保存</button>
                    <p style={{ fontSize: 12, opacity: 0.7 }}>{config.provider === "google"
                        ? "在 Google Cloud Console 开通结算，启用 Maps JavaScript API、Places API (New) 和 Routes API，再创建密钥。"
                        : "在高德开放平台（console.amap.com）创建“Web端(JS API)”类型的 Key，会同时得到安全密钥。"}</p>
                </div>
            ) : (
                <>
                    <div className="am-map">
                        <div ref={box} style={{ position: "absolute", inset: 0 }} />
                        <div className="am-float am-row" style={{ top: 10, left: 12, right: 12, padding: 4 }}>
                            <input style={{ background: "transparent" }} placeholder="搜索地点" value={word} onChange={e => setWord(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) search(); }} />
                            <button type="button" className="am-icon" aria-label="搜索" onClick={search}><Search size={19} /></button>
                        </div>
                        <button type="button" className="am-float am-icon" style={{ right: 12, bottom: 28 }} aria-label="定位到我" onClick={locate}><LocateFixed size={20} /></button>
                    </div>
                    <div className="am-sheet">
                        {list.length > 0 ? list.map(p => (
                            <div key={p.id} className="am-row" style={{ borderBottom: "1px solid #8882" }}>
                                <button type="button" style={{ flex: 1, minWidth: 0, textAlign: "left", whiteSpace: "normal" }} onClick={() => engine.current?.show(p)}>{p.name}<br /><small style={{ opacity: 0.6 }}>{p.address}</small></button>
                                <button type="button" className="am-chip" onClick={() => { setFrom(p.name); setList([]); }}>从这出发</button>
                                <button type="button" className="am-main" onClick={() => { setTo(p.name); setList([]); }}>去这里</button>
                            </div>
                        )) : (
                            <>
                                <div className="am-row">
                                    <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 8 }}>
                                        <input aria-label="出发点" placeholder="出发点（不填就是我的位置）" value={from} onChange={e => setFrom(e.target.value)} />
                                        <input aria-label="目的地" placeholder="目的地" value={to} onChange={e => setTo(e.target.value)} />
                                    </div>
                                    <button type="button" className="am-icon" aria-label="交换起终点" onClick={() => { setFrom(to); setTo(from); }}><ArrowUpDown size={19} /></button>
                                </div>
                                <div className="am-row">
                                    {([["drive", "驾车"], ["transit", "公交"], ["ride", "骑行"], ["walk", "步行"]] as const).map(([id, name]) => (
                                        <button type="button" key={id} className="am-chip" style={{ flex: 1 }} aria-pressed={mode === id} onClick={() => setMode(id)}>{name}</button>
                                    ))}
                                </div>
                                <div className="am-row">
                                    <select aria-label="请谁规划" value={who} onChange={e => setWho(e.target.value)}>
                                        <option value="">只看路线</option>
                                        {people.map(c => <option key={c.id} value={c.id}>请{c.name}规划</option>)}
                                    </select>
                                    <button type="button" className="am-main" disabled={busy} onClick={() => void makePlan()}>规划路线</button>
                                </div>
                                {plan && (
                                    <div style={{ fontSize: 14 }}>
                                        <b>{plan.title}</b><div>{plan.summary}</div>
                                        {plan.say && <p className="whitespace-pre-wrap">{plan.say}</p>}
                                        <ol style={{ paddingLeft: 20, listStyle: "decimal" }}>{plan.steps.map((x, i) => <li key={i}>{x}</li>)}</ol>
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                </>
            )}
        </div>
    );
}
