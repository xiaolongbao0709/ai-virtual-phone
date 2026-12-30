"use client";

import { scrollWithin } from "@/lib/scroll-within";
import { useEffect, useRef, useState } from "react";
import { ArrowUpDown, Briefcase, ChevronLeft, House, Coffee, LocateFixed, MapPin, Route, Search, Settings2, ShoppingBag, Star, TrainFront, Trees, Utensils, X } from "lucide-react";
import { hydrateKvDb, kvGet, kvSet } from "@/lib/kv-db";
import { createEngine, distanceText, hasKey, sdkLoaded, type MapConfig, type MapEngine, type Mode, type Plan, type Poi, type Provider } from "@/lib/map-providers";
import { routeText } from "@/components/chat/route-card";
import { createOrGetSession, hydrateChatStorage, loadChatContacts, pushChatMessage } from "@/lib/chat-storage";
import { loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "@/lib/settings-storage";
import { simpleLLMCallPreferStream } from "@/lib/simple-llm-stream";

const STORE = "amap-config";
const FAV = "amap-favorites";
const RECENT = "amap-recent";
const PLACES = "amap-places";
const WHO = "amap-who";
const SHORTCUTS = [["home", "家", House, "#007aff"], ["work", "公司", Briefcase, "#a2845e"]] as const;
type Places = Partial<Record<"home" | "work", Fav>>;
type Fav = { name: string; address: string };
type Recent = { from: string; to: string; mode: Mode };
const MODES = [["drive", "驾车"], ["transit", "公交"], ["ride", "骑行"], ["walk", "步行"]] as const;
const NEARBY = [["美食", Utensils, "#ff9500"], ["咖啡", Coffee, "#a2845e"], ["超市", ShoppingBag, "#ff2d55"], ["地铁站", TrainFront, "#007aff"], ["公园", Trees, "#34c759"]] as const;
const TABS = [["search", "地点", MapPin], ["route", "路线", Route], ["fav", "收藏", Star]] as const;
const CSS = `
.am{position:absolute;inset:0;z-index:50;overflow:hidden;background:var(--c-bg,#fff);color:var(--c-text,#000);--g:color-mix(in srgb,var(--c-bg,#fff) 68%,transparent);--top:var(--page-header-safe-top,48px);--bot:calc(env(safe-area-inset-bottom,0px) + 14px)}
@layer base{.am button{font:inherit;cursor:pointer;background:none;border:0;color:inherit;white-space:nowrap}}
.am button:disabled{opacity:.4}
.am .glass{background:var(--g);backdrop-filter:blur(22px) saturate(180%);-webkit-backdrop-filter:blur(22px) saturate(180%);box-shadow:0 8px 30px #0002,inset 0 0 0 1px #8883}
.am .pill{min-width:44px;height:44px;flex-shrink:0;border-radius:999px;display:flex;align-items:center;justify-content:center;gap:6px;padding:0 14px;font-weight:600}
.am input,.am select{font-size:16px;min-width:0;width:100%;height:44px;padding:0 16px;border:0;border-radius:999px;background:#8881;color:inherit}
.am-map{position:absolute;inset:0}
.am-top{position:absolute;z-index:5;top:var(--top);left:16px;right:16px;display:flex;gap:8px;align-items:center}
.am .am-search{flex:1;min-width:0;padding:0 4px 0 14px}.am .am-search input{background:none;padding:0 4px}
.am-dock{position:absolute;z-index:5;left:12px;right:12px;bottom:var(--bot);top:calc(var(--top) + 56px);display:flex;flex-direction:column;justify-content:flex-end;gap:10px;pointer-events:none}
.am-dock>*{pointer-events:auto}
.am-sheet{max-height:min(68%,520px);min-height:0;overflow-y:auto;padding:8px 14px 14px;border-radius:32px;display:flex;flex-direction:column;gap:10px}
.am-sheet>*{flex-shrink:0}
.am .am-grab{align-self:center;width:64px;height:18px;padding:0}.am-grab::after{content:"";display:block;width:36px;height:5px;margin:auto;border-radius:9px;background:#8886}
.am-row{display:flex;gap:8px;align-items:center}
.am-bar{display:flex;justify-content:space-between;align-items:center}
.am-tabs{display:flex;border-radius:999px;padding:4px}
.am .am-tab{display:flex;flex-direction:column;align-items:center;width:76px;padding:6px 0;border-radius:999px;font-size:11px;font-weight:600}
.am .am-tab[aria-pressed=true]{color:#007aff;background:#8882}
.am .am-round{width:56px;height:56px}
.am .am-main{background:#007aff;color:#fff}
.am .am-chip{background:#8882}.am .am-chip[aria-pressed=true]{background:#007aff;color:#fff}
.am .am-near{flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;font-size:12px}
.am-near i{width:48px;height:48px;border-radius:50%;display:grid;place-items:center;color:#fff}
.am-group{background:#8881;border-radius:22px;padding:0 12px}
.am-item{padding:10px 0;border-bottom:1px solid #8883}.am-item[data-focus]{background:#007aff1f;border-radius:14px;padding:10px 8px}.am-item:last-child{border:0}
.am-more{margin-top:8px;gap:16px;font-size:13px;color:#007aff}.am .am-more button{padding:0}
.am-item small,.am-empty{opacity:.55}.am-empty{text-align:center;padding:14px 0}
.am-tip{align-self:center;padding:8px 16px;border-radius:999px;font-size:13px;text-align:center}
.am-set{position:absolute;inset:0;overflow-y:auto;padding:calc(var(--top) + 60px) 16px var(--bot);display:flex;flex-direction:column;gap:14px}
.am .amap-logo,.am .amap-copyright{bottom:calc(var(--bot) + 70px)!important}
.am .gm-style-cc,.am .gm-style>div:has(>a[href*="google"]){bottom:calc(var(--bot) + 70px)!important}
`;

export function AmapApp({ onClose }: { onClose: () => void }) {
    const [config, setConfig] = useState<MapConfig | null>(null);
    const [active, setActive] = useState<MapConfig | null>(null); // 已保存、正在使用的配置
    const [editing, setEditing] = useState(false);
    const [word, setWord] = useState("");
    const [list, setList] = useState<Poi[]>([]);
    const [tip, setTip] = useState("");
    const planRun = useRef(0); // 返回或重新规划时，丢弃旧请求的结果
    const [tab, setTab] = useState<"search" | "route" | "fav">("search");
    const [open, setOpen] = useState(true);
    const [places, setPlaces] = useState<Places>({});
    const [sharing, setSharing] = useState<Fav | null>(null); // 等待选择发给谁的地点
    const [favs, setFavs] = useState<Fav[]>([]);
    const [recent, setRecent] = useState<Recent[]>([]);
    const [pick, setPick] = useState<{ list: Poi[]; text: string } | null>(null);
    const [picking, setPicking] = useState(false);
    const [sent, setSent] = useState("");
    const [focus, setFocus] = useState(""); // 在地图上点中的地点
    useEffect(() => { if (focus) scrollWithin(document.getElementById(`am-poi-${focus}`), "nearest"); }, [focus, open, tab]);
    const box = useRef<HTMLDivElement>(null);
    const engine = useRef<MapEngine | null>(null);

    useEffect(() => {
        void hydrateKvDb().then(() => {
            let c: MapConfig = { provider: "amap", key: "", code: "", gkey: "" };
            try { c = { ...c, ...JSON.parse(kvGet(STORE) || "{}") }; } catch { /* 用空配置 */ }
            setConfig(c);
            try { setRecent(JSON.parse(kvGet(RECENT) || "[]")); } catch { /* 忽略坏数据 */ }
            try { setFavs(JSON.parse(kvGet(FAV) || "[]")); } catch { /* 忽略坏数据 */ }
            setActive(c);
            setEditing(!hasKey(c));
            setWho(kvGet(WHO) || "");
            try { setPlaces(JSON.parse(kvGet(PLACES) || "{}")); } catch { /* 忽略坏数据 */ }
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

    const spots = useRef(new Map<string, Poi>()); // 地图上选过的点，规划路线时直接用坐标
    const tap = useRef<(spot: () => Promise<Poi>) => void>(() => {});
    const picks = useRef(0); // 连续点选时只保留最后一次
    // 面板开着时点地图只收起面板，收起后再点才选点；看路线时不选点
    tap.current = spot => {
        if (sharing) return;
        if (open) return setOpen(false);
        if (!plan && !busy) pickSpot(spot);
    };

    function pickSpot(spot: () => Promise<Poi>) {
        const id = ++picks.current;
        setTip("读取地点中…");
        run(spot().then(p => {
            if (id !== picks.current) return;
            spots.current.set(p.name, p);
            planRun.current++;
            setPlan(null);
            setList([p]);
            setFocus(p.id);
            engine.current?.pins([p], () => { setTab("search"); setOpen(true); });
            setTab("search");
            setOpen(true);
            setTip("");
        }));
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
            made.onTap(spot => tap.current(spot));
            locate();
        }));
        return () => { dead = true; engine.current?.destroy(); engine.current = null; el.remove(); };
    }, [active, editing]);

    function search(text = word, nearby = false) {
        if (!text.trim()) return;
        if (!engine.current) return setTip("地图还没加载好，稍等一下再搜");
        setTip("搜索中…");
        setOpen(true);
        run(engine.current.search(text.trim(), nearby).then(pois => {
            setList(pois);
            setFocus("");
            engine.current?.pins(pois, p => { setFocus(p.id); setTab("search"); setOpen(true); });
            setPlan(null);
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
        const id = ++planRun.current;
        setBusy(true);
        setPlan(null);
        setList([]);
        setTip("规划中…");
        await run((async () => {
            const find = async (name: string) => {
                const hit = spots.current.get(name) || (await map.search(name))[0];
                if (!hit) throw new Error(`没有找到“${name}”`);
                return hit;
            };
            const start = from.trim() ? await find(from.trim()) : null;
            const end = await find(to.trim());
            const p = await map.route(start, end, mode);
            const title = `${start?.name || "我的位置"} 到 ${end.name}（${{ drive: "驾车", transit: "公交", ride: "骑行", walk: "步行" }[mode]}）`;
            if (id !== planRun.current) return;
            setPlan({ ...p, title });
            const item = { from: from.trim(), to: to.trim(), mode };
            const history = [item, ...recent.filter(r => r.from !== item.from || r.to !== item.to || r.mode !== item.mode)].slice(0, 5);
            setRecent(history);
            kvSet(RECENT, JSON.stringify(history));
            setTip("");
            const c = people.find(x => x.id === who);
            if (!c) return;
            setTip(`${c.name}正在看路线…`);
            const say = await narrate(c, title, p);
            if (id !== planRun.current) return;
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
        setPlan(null);
        setTip("");
        spots.current.clear(); // 换服务商后坐标体系不同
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

    // 返回按层级逐步退出：设置页 → 结果 → 标签页 → 关闭应用
    function back() {
        setTip("");
        if (editing && active && hasKey(active)) { setConfig(active); setEditing(false); }
        else if (!editing && (plan || (tab === "search" && list.length))) { planRun.current++; setPlan(null); setList([]); engine.current?.clear(); }
        else if (!editing && tab !== "search") setTab("search");
        else onClose();
    }

    async function share() {
        if (!plan) return;
        const c = people.find(x => x.id === who);
        if (!c) return setTip("先在“请谁规划”里选一个角色");
        const key = `${c.id}|${plan.title}|${plan.summary}`;
        if (sent === key) return;
        setSent(key); // 先占位，防止连点发两次
        try {
            await hydrateChatStorage();
            if (!loadChatContacts().some(x => x.characterId === c.id)) throw new Error(`先在聊天里添加${c.name}为好友`);
            const session = createOrGetSession(c.id);
            pushChatMessage({ sessionId: session.id, role: "user", content: `[路线分享] ${routeText(plan.data)}`, mediaType: "route_card", mediaData: { route: plan.data } });
            setTip(`已发给${c.name}，到聊天里继续聊`);
        } catch (e) {
            setSent("");
            setTip(e instanceof Error ? e.message : "发送失败");
        }
    }

    // 只让角色在真实搜索结果里挑，避免编造地点
    async function recommend() {
        const c = people.find(x => x.id === who);
        if (!c) return setTip("先选一个角色");
        const api = loadApiConfigs().find(a => a.id === resolveBinding(loadBindingConfig(), c.id, "sms").apiConfigId);
        if (!api) return setTip(`${c.name}还没有绑定可用的 API`);
        const found = list;
        setPicking(true);
        setTip("");
        try {
            const res = await simpleLLMCallPreferStream(api, [{ role: "user", content: `你扮演${c.name}。人设：${c.persona}\n对方搜索了“${word}”，请从下面的结果里挑一个推荐给对方，用你的口吻简短说明。只能依据名称和地址，不要编造评分、价格、营业时间或菜品。\n${found.map(x => `${x.name}（${x.address}）`).join("\n")}` }], { label: c.name });
            if (!res.content?.trim()) throw new Error(res.error || "对方没有回复");
            setPick({ list: found, text: `${c.name}：${res.content.trim()}` });
        } catch (e) {
            setTip(e instanceof Error ? e.message : "推荐失败");
        }
        setPicking(false);
    }

    function toggleFav({ name, address }: Fav) {
        const next = favs.some(f => f.name === name && f.address === address)
            ? favs.filter(f => f.name !== name || f.address !== address)
            : [{ name, address }, ...favs];
        setFavs(next);
        kvSet(FAV, JSON.stringify(next));
    }

    function goTo(name: string) { setTo(name); setPlan(null); setTab("route"); setOpen(true); }
    // 看地点时收起面板，露出地图
    function show(p: Poi) { setOpen(false); engine.current?.show(p); }

    // 收藏只存名称和地址，点开时重新搜索，换地图服务也能用
    function openFav(f: Fav) {
        if (!engine.current) return;
        run(engine.current.search(f.name).then(pois => {
            const hit = pois.find(p => p.address === f.address) || pois[0];
            if (hit) show(hit); else setTip("没有找到这个地点");
        }));
    }

    const chooseWho = (id: string) => { setWho(id); kvSet(WHO, id); };

    function savePlace(slot: "home" | "work", place?: Fav) {
        const next = { ...places, [slot]: place && { name: place.name, address: place.address } };
        setPlaces(next);
        kvSet(PLACES, JSON.stringify(next));
        if (place) setTip(`已设为${slot === "home" ? "家" : "公司"}`);
    }

    async function sendPlace(c: Character, p: Fav) {
        setSharing(null);
        try {
            await hydrateChatStorage();
            if (!loadChatContacts().some(x => x.characterId === c.id)) throw new Error(`先在聊天里添加${c.name}为好友`);
            pushChatMessage({ sessionId: createOrGetSession(c.id).id, role: "user", content: `[位置分享] ${p.name}（${p.address}）`, mediaType: "location", mediaData: { label: p.name, address: p.address } });
            setTip(`已发给${c.name}，到聊天里继续聊`);
        } catch (e) {
            setTip(e instanceof Error ? e.message : "发送失败");
        }
    }

    // 只带名称和地址跳转，由地图应用自己搜索
    const external = (p: Fav) => {
        const q = encodeURIComponent(`${p.name} ${p.address}`);
        return active?.provider === "google" ? `https://www.google.com/maps/search/?api=1&query=${q}` : `https://uri.amap.com/search?keyword=${q}`;
    };

    const row = (p: Fav & { meters?: number }, key: string, onShow: () => void, order?: { n: number; id: string }) => {
        const saved = favs.some(f => f.name === p.name && f.address === p.address);
        return (
            <div key={key} id={order && `am-poi-${order.id}`} className="am-item" data-focus={order && focus === order.id ? "" : undefined}>
                <div className="am-row">
                    <button type="button" style={{ flex: 1, minWidth: 0, textAlign: "left", whiteSpace: "normal" }} onClick={onShow}><b>{order && `${order.n}. `}{p.name}</b><br /><small>{p.meters !== undefined && `直线 ${distanceText(p.meters)} · `}{p.address}</small></button>
                    <button type="button" className="pill" aria-label="收藏" aria-pressed={saved} onClick={() => toggleFav(p)}><Star size={20} color={saved ? "#f5a623" : "currentColor"} fill={saved ? "#f5a623" : "none"} /></button>
                </div>
                <div className="am-row">
                    <button type="button" className="pill am-main" style={{ flex: 1, height: 36 }} onClick={() => goTo(p.name)}>去这里</button>
                    <button type="button" className="pill am-chip" style={{ height: 36 }} onClick={() => { setFrom(p.name); setPlan(null); setTab("route"); }}>从这出发</button>
                    <button type="button" className="pill am-chip" style={{ height: 36 }} onClick={() => setSharing(p)}>发给TA</button>
                </div>
                <div className="am-row am-more">
                    <a href={external(p)} target="_blank" rel="noreferrer">在地图应用中打开</a>
                    {SHORTCUTS.map(([slot, label]) => <button type="button" key={slot} onClick={() => savePlace(slot, p)}>设为{label}</button>)}
                </div>
            </div>
        );
    };

    const field = (label: string, name: "key" | "code" | "gkey", type = "text") => (
        <label>{label}<input type={type} value={config![name]} onChange={e => setConfig({ ...config!, [name]: e.target.value })} /></label>
    );

    return (
        <div className="am">
            <style>{CSS}</style>
            {editing && config ? (
                <div className="am-set">
                    <h1 style={{ fontSize: 34, fontWeight: 700 }}>地图密钥</h1>
                    <div className="am-row">
                        {([["amap", "高德"], ["google", "谷歌"]] as const).map(([id, name]) => (
                            <button type="button" key={id} className="pill am-chip" style={{ flex: 1 }} aria-pressed={active?.provider === id} onClick={() => switchTo(id)}>{name}</button>
                        ))}
                    </div>
                    {config.provider === "google" ? field("Google Maps API Key", "gkey", "password") : <>{field("Key", "key")}{field("安全密钥", "code", "password")}</>}
                    <button type="button" className="pill am-main" onClick={save}>保存</button>
                    {tip && <p role="status">{tip}</p>}
                    <p style={{ fontSize: 13, opacity: 0.55 }}>{config.provider === "google"
                        ? "在 Google Cloud Console 开通结算，启用 Maps JavaScript API、Places API (New) 和 Routes API，再创建密钥。"
                        : "在高德开放平台（console.amap.com）创建“Web端(JS API)”类型的 Key，会同时得到安全密钥。"}</p>
                </div>
            ) : <div ref={box} className="am-map" />}

            <div className="am-top">
                <button type="button" className="pill glass" aria-label="返回" onClick={back}><ChevronLeft size={24} /></button>
                {editing ? <span style={{ flex: 1 }} /> : <div className="pill glass am-search">
                    <Search size={18} style={{ opacity: 0.5, flexShrink: 0 }} />
                    <input placeholder="搜索地点" value={word} onChange={e => setWord(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { setTab("search"); search(); } }} />
                    {word && <button type="button" className="pill" aria-label="开始搜索" onClick={() => { setTab("search"); search(); }}><Search size={18} color="#007aff" /></button>}
                </div>}
                <button type="button" className="pill glass" aria-label={editing ? "看地图" : "密钥设置"} onClick={() => { setTip(""); setEditing(v => !v); }}>{editing ? <X size={20} /> : <Settings2 size={20} />}</button>
            </div>

            {!editing && <div className="am-dock">
                {tip && <div role="status" className="am-tip glass">{tip}</div>}
                {sharing && <div className="am-sheet glass" style={{ padding: 14 }}>
                    <b>把“{sharing.name}”发给谁</b>
                    <div className="am-row" style={{ flexWrap: "wrap" }}>
                        {people.map(c => <button type="button" key={c.id} className="pill am-chip" onClick={() => void sendPlace(c, sharing)}>{c.name}</button>)}
                        {!people.length && <span>还没有角色，先到“角色”里添加</span>}
                    </div>
                    <button type="button" className="pill" onClick={() => setSharing(null)}>取消</button>
                </div>}
                {open && !sharing && <div className="am-sheet glass">
                    <button type="button" className="am-grab" aria-label="收起面板" onClick={() => setOpen(false)} />
                    {tab === "search" && <>
                        <div className="am-row">
                            {NEARBY.map(([k, Icon, color]) => <button type="button" key={k} className="am-near" aria-label={`附近${k}`} onClick={() => { setWord(k); search(k, true); }}><i style={{ background: color }}><Icon size={22} /></i>{k}</button>)}
                        </div>
                        <button type="button" className="pill am-chip" onClick={() => { const map = engine.current; if (map) pickSpot(() => map.mine()); else setTip("地图还没加载好"); }}><LocateFixed size={18} />我的位置（可发给TA、收藏）</button>
                        <small style={{ opacity: 0.55, textAlign: "center" }}>收起面板后，点地图任意位置可以选点</small>
                        {list.length > 0 && <>
                            <div className="am-row">
                                <select aria-label="请谁推荐" value={who} onChange={e => chooseWho(e.target.value)}>
                                    <option value="">选一个角色</option>
                                    {people.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                                </select>
                                <button type="button" className="pill am-main" disabled={picking} onClick={() => void recommend()}>{picking ? "挑选中…" : "帮我挑"}</button>
                            </div>
                            {pick?.list === list && <p className="whitespace-pre-wrap">{pick.text}</p>}
                            <div className="am-group">{list.map((p, i) => row(p, p.id, () => show(p), { n: i + 1, id: p.id }))}</div>
                        </>}
                    </>}
                    {tab === "fav" && <div className="am-row">
                        {SHORTCUTS.map(([slot, label, Icon, color]) => {
                            const p = places[slot];
                            return <div key={slot} className="am-group am-row" style={{ flex: 1, minWidth: 0, padding: 8 }}>
                                <button type="button" className="am-row" style={{ flex: 1, minWidth: 0, textAlign: "left" }} onClick={() => p ? goTo(p.name) : setTip(`在任一地点下点“设为${label}”`)}>
                                    <Icon size={22} color={color} style={{ flexShrink: 0 }} />
                                    <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}><b>{label}</b><br /><small style={{ opacity: 0.55 }}>{p?.name || "未设置"}</small></span>
                                </button>
                                {p && <button type="button" aria-label={`清除${label}`} onClick={() => savePlace(slot)}><X size={16} /></button>}
                            </div>;
                        })}
                    </div>}
                    {tab === "fav" && (favs.length ? <div className="am-group">{favs.map(f => row(f, f.name + f.address, () => openFav(f)))}</div> : <p className="am-empty">点地点旁的星标，就能收藏到这里</p>)}
                        {tab === "route" && <>
                            <div className="am-row">
                                <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 8 }}>
                                    <input aria-label="出发点" placeholder="出发点（不填就是我的位置）" value={from} onChange={e => setFrom(e.target.value)} />
                                    <input aria-label="目的地" placeholder="目的地" value={to} onChange={e => setTo(e.target.value)} />
                                </div>
                                <button type="button" className="pill am-chip" aria-label="交换起终点" onClick={() => { setFrom(to); setTo(from); }}><ArrowUpDown size={19} /></button>
                            </div>
                            <div className="am-row">
                                {MODES.map(([id, name]) => <button type="button" key={id} className="pill am-chip" style={{ flex: 1 }} aria-pressed={mode === id} onClick={() => setMode(id)}>{name}</button>)}
                            </div>
                            <div className="am-row">
                                <select aria-label="请谁规划" value={who} onChange={e => chooseWho(e.target.value)}>
                                    <option value="">只看路线</option>
                                    {people.map(c => <option key={c.id} value={c.id}>请{c.name}规划</option>)}
                                </select>
                                <button type="button" className="pill am-main" disabled={busy} onClick={() => void makePlan()}>规划路线</button>
                            </div>
                            {!plan && recent.length > 0 && <div>
                                <div className="am-row" style={{ justifyContent: "space-between" }}><small style={{ opacity: 0.6 }}>最近路线（点一下填入）</small><button type="button" style={{ color: "#007aff", fontSize: 13 }} onClick={() => { setRecent([]); kvSet(RECENT, "[]"); }}>清除</button></div>
                                {recent.map(r => (
                                    <button type="button" key={`${r.from}|${r.to}|${r.mode}`} style={{ display: "block", width: "100%", textAlign: "left" }} onClick={() => { setFrom(r.from); setTo(r.to); setMode(r.mode); }}>
                                        {r.from || "我的位置"} 到 {r.to}（{MODES.find(m => m[0] === r.mode)?.[1]}）
                                    </button>
                                ))}
                            </div>}
                            {plan && <div className="am-group" style={{ fontSize: 14, padding: 14 }}>
                                <b>{plan.title}</b><div>{plan.summary}</div>
                                <button type="button" className="pill am-chip" style={{ marginTop: 8, width: "100%" }} onClick={() => setOpen(false)}>看地图上的路线</button>
                                <button type="button" className="pill am-main" style={{ margin: "8px 0" }} onClick={() => void share()}>{who ? "发到聊天" : "发到聊天（先选角色）"}</button>
                                <a href={external({ name: to, address: "" })} target="_blank" rel="noreferrer" style={{ display: "block", color: "#007aff", marginBottom: 8 }}>在地图应用中打开目的地</a>
                                {plan.say && <p className="whitespace-pre-wrap">{plan.say}</p>}
                                <ol style={{ paddingLeft: 20, listStyle: "decimal" }}>{plan.steps.map((x, i) => <li key={i}>{x}</li>)}</ol>
                            </div>}
                        </>}
                </div>}
                <div className="am-bar">
                    <div className="am-tabs glass">
                        {TABS.map(([id, name, Icon]) => <button type="button" key={id} className="am-tab" aria-pressed={open && tab === id} onClick={() => { setOpen(!(open && tab === id)); setTab(id); }}><Icon size={24} />{name}</button>)}
                    </div>
                    <button type="button" className="pill glass am-round" aria-label="定位到我" onClick={() => { setOpen(false); locate(); }}><LocateFixed size={24} /></button>
                </div>
            </div>}
        </div>
    );
}
