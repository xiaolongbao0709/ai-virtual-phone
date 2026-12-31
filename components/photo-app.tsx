"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Check, ChevronDown, ChevronLeft, Clock, Grid3x3, Heart, Images, Layers, Search, SlidersHorizontal, Star, Tag, FolderX, Users, Plus, Trash2, ChevronRight, Download, Sparkles } from "lucide-react";
import { hydrateKvDb } from "@/lib/kv-db";
import { loadCharacters } from "@/lib/character-storage";
import { CharacterAlbum } from "./character-album";
import { toGrayscale } from "@/lib/grayscale";
import type { Character } from "@/lib/character-types";
import { generateImageFromConfiguredApi, hasCharacterReferenceImage } from "@/lib/image-generation-service";

type Photo = { id: string; blob: Blob; added: number; shot: number; fav?: boolean; edited?: boolean; rating?: number; tags: string[]; url?: string; prompt?: string };

// 照片体积大，单独存 IndexedDB
function store<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>) {
    return new Promise<T>((ok, fail) => {
        const open = indexedDB.open("photo-app", 1);
        open.onupgradeneeded = () => open.result.createObjectStore("p", { keyPath: "id" });
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
            const tx = open.result.transaction("p", mode), req = run(tx.objectStore("p"));
            tx.oncomplete = () => { ok(req.result); open.result.close(); };
            tx.onerror = () => fail(tx.error);
        };
    });
}

const FILTERS = [["all", "所有项目", Grid3x3], ["fav", "个人收藏", Heart], ["edited", "已编辑", SlidersHorizontal], ["shared", "与你共享", Users], ["mine", "由我拍摄", Images], ["loose", "不在相簿中", FolderX], ["rated", "评分", Star], ["ai", "AI 生成", Sparkles]] as const;
const STYLES = ["写实照片", "日系动漫", "胶片质感", "水彩插画"];
const WALLS = ["流动拼贴", "相纸叠叠", "爱心拼图", "双条胶片"];
const HEART = [1, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 16, 17, 18, 22]; // 5×5 网格里的爱心

const CSS = `
.ph{position:absolute;inset:0;z-index:50;background:var(--c-bg,#fff);color:var(--c-text,#000);--g:color-mix(in srgb,var(--c-bg,#fff) 68%,transparent)}
/* 放进 base 层，避免盖掉子页面的 Tailwind 尺寸和按钮颜色 */
@layer base{.ph button{font:inherit;cursor:pointer;background:none;border:0;color:inherit}}
.ph .glass{background:var(--g);backdrop-filter:blur(22px) saturate(180%);-webkit-backdrop-filter:blur(22px) saturate(180%);box-shadow:0 8px 30px #0002,inset 0 0 0 1px #8883}
.ph .ph-role .glass{background:var(--c-bg,#fff);backdrop-filter:none;-webkit-backdrop-filter:none;box-shadow:none}
.ph .ph-role .glass:not([aria-pressed="true"]){background:color-mix(in srgb,currentColor 6%,var(--c-bg,#fff))}
.ph .ph-role button:focus-visible,.ph .ph-role summary:focus-visible,.ph .ph-role label:focus-within{outline:2px solid #007aff;outline-offset:2px}
.ph-top{position:absolute;z-index:4;top:var(--page-header-safe-top,48px);left:12px;right:12px;display:flex;justify-content:space-between}
.ph .pill{min-width:44px;height:44px;border-radius:999px;display:flex;align-items:center;justify-content:center;padding:0 11px;white-space:nowrap;font-weight:600}
.ph-scroll{height:100%;overflow-y:auto;padding:calc(var(--page-header-safe-top,48px) + 60px) 0 110px}
.ph-grid{display:grid;grid-template-columns:repeat(5,1fr);gap:3px}.ph-grid button{aspect-ratio:1;padding:0}
@layer base{:where(.ph) img{width:100%;height:100%;object-fit:cover;display:block}}
.ph .menu{position:absolute;z-index:6;top:calc(var(--page-header-safe-top,48px) + 4px);left:50%;transform:translateX(-50%);width:min(290px,80%);max-height:72%;overflow-y:auto;border-radius:34px;padding:10px}
.ph .row{display:flex;align-items:center;gap:14px;width:100%;padding:11px 14px;text-align:left}
.ph .seg{flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;padding:10px;border-radius:24px;font-size:13px;font-weight:600}
.ph .on{background:#8882}
.ph-bottom{position:absolute;z-index:4;left:20px;right:20px;bottom:calc(env(safe-area-inset-bottom) + 14px);display:flex;justify-content:space-between;align-items:center}
.ph .tab{display:flex;flex-direction:column;align-items:center;width:84px;padding:6px 0;border-radius:999px;font-size:11px;font-weight:600}
.ph .tab.on{color:#007aff}
.wall{margin:12px 16px;display:grid;gap:4px;grid-template-columns:repeat(3,1fr)}.wall>*{aspect-ratio:1;overflow:hidden;border-radius:8px}
.wall.w0>:first-child{grid-area:span 2/span 2}
.wall.w1{gap:0}.wall.w1>*{border:6px solid #fff;border-bottom-width:18px;border-radius:2px;box-shadow:0 3px 8px #0004;transform:rotate(-5deg)}.wall.w1>:nth-child(even){transform:rotate(4deg)}
.wall.w2{grid-template-columns:repeat(5,1fr)}
.wall.w3{display:flex;flex-wrap:wrap;background:#111;padding:8px;border-radius:8px}.wall.w3>*{width:calc(33.3% - 3px);border-radius:2px}
`;

export function PhotoApp({ onClose }: { onClose: () => void }) {
    const [photos, setPhotos] = useState<Photo[]>([]);
    const [tab, setTab] = useState<"lib" | "sets">("lib");
    const [roleAlbum, setRoleAlbum] = useState(false);
    const [filter, setFilter] = useState("all");
    const [tag, setTag] = useState("");
    const [sort, setSort] = useState<"added" | "shot">("shot");
    const [menu, setMenu] = useState<"" | "filter" | "wall">("");
    const [tagsOpen, setTagsOpen] = useState(false);
    const [query, setQuery] = useState<string | null>(null);
    const [viewId, setViewId] = useState("");
    const [wall, setWall] = useState(0);
    const [tip, setTip] = useState("");

    const [picked, setPicked] = useState<string[] | null>(null); // 非 null 即多选模式
    const [confirmDel, setConfirmDel] = useState("");
    const [keyword, setKeyword] = useState("");
    const touchX = useRef(0);
    const [ai, setAi] = useState(false);
    const [prompt, setPrompt] = useState("");
    const [style, setStyle] = useState("");
    const [roles, setRoles] = useState<Character[]>([]);
    const [roleId, setRoleId] = useState("");
    const [busy, setBusy] = useState(false);
    const [aiTip, setAiTip] = useState("");
    const abort = useRef<AbortController | null>(null);

    useEffect(() => () => abort.current?.abort(), []);

    async function openAi(text?: string) {
        if (text !== undefined) { setPrompt(text); setStyle(""); }
        setMenu(""); setViewId(""); setPicked(null); setAiTip(""); setAi(true);
        await hydrateKvDb();
        setRoles(loadCharacters().filter(c => hasCharacterReferenceImage(c.id)));
    }
    async function generate() {
        const description = [prompt.trim(), style].filter(Boolean).join("，");
        const control = new AbortController();
        abort.current = control;
        setBusy(true); setAiTip("正在生成，可能要等几十秒…");
        try {
            await hydrateKvDb();
            const result = await generateImageFromConfiguredApi({ description, characterId: roleId || undefined, useReferenceImage: !!roleId, signal: control.signal });
            if (!result) return setAiTip("还不能生图：请先到设置里开启生图，并填好接口地址、密钥和模型");
            const id = crypto.randomUUID(), now = Date.now();
            put({ id, blob: result.blob, added: now, shot: now, tags: ["AI生成"], prompt: description, url: URL.createObjectURL(result.blob) });
            setAi(false); setAiTip(""); setTab("lib"); setFilter("all"); setTag(""); setQuery(null); setViewId(id);
        } catch (e) {
            setAiTip(control.signal.aborted ? "已取消" : `生成失败：${e instanceof Error ? e.message : "未知错误"}`);
        } finally {
            setBusy(false);
        }
    }

    useEffect(() => {
        store<Photo[]>("readonly", s => s.getAll())
            .then(all => setPhotos(all.map(p => ({ ...p, url: URL.createObjectURL(p.blob) }))))
            .catch(() => setTip("读取照片失败"));
    }, []);

    function put({ url, ...p }: Photo) {
        setPhotos(list => [...list.filter(x => x.id !== p.id), { ...p, url }]);
        store("readwrite", s => s.put(p)).catch(() => setTip("保存失败，可能是存储空间不足"));
    }
    function add(files: FileList | null) {
        Array.from(files || []).forEach(f => put({ id: crypto.randomUUID(), blob: f, added: Date.now(), shot: f.lastModified, tags: [], url: URL.createObjectURL(f) }));
    }

    const tags = [...new Set(photos.flatMap(p => p.tags))];
    // 关键词就是相簿；「黑白」是滤镜标记，不算相簿
    const albums = tags.filter(t => t !== "黑白").map(name => {
        const list = photos.filter(p => p.tags.includes(name)).sort((a, b) => a[sort] - b[sort]);
        return { name, count: list.length, cover: list[list.length - 1] };
    });
    const shown = photos.filter(p =>
        (filter === "all" || filter === "mine" || (filter === "fav" && p.fav) || (filter === "edited" && p.edited) || (filter === "loose" && !p.tags.length) || (filter === "rated" && p.rating) || (filter === "ai" && p.prompt))
        && (!tag || p.tags.includes(tag))
        && (!query || `${p.tags.join(" ")} ${p.prompt || ""} ${new Date(p.shot).toLocaleDateString("zh-CN")}`.includes(query))
    ).sort((a, b) => a[sort] - b[sort]);
    const view = photos.find(p => p.id === viewId);
    const gray = (p: Photo) => ({ filter: p.tags.includes("黑白") ? "grayscale(1)" : "none" });

    const index = shown.findIndex(p => p.id === viewId);
    function step(d: number) {
        const next = shown[index + d];
        if (next) { setViewId(next.id); setConfirmDel(""); setKeyword(""); }
    }
    function remove(ids: string[]) {
        setPhotos(l => l.filter(x => { if (!ids.includes(x.id)) return true; URL.revokeObjectURL(x.url!); return false; }));
        ids.forEach(id => store("readwrite", s => s.delete(id)).catch(() => setTip("删除失败")));
        setConfirmDel("");
    }
    function addTag(list: Photo[]) {
        const t = keyword.trim();
        if (!t) return;
        list.forEach(p => put({ ...p, tags: [...new Set([...p.tags, t])] }));
        setKeyword("");
    }
    async function saveGray(p: Photo) {
        try {
            const blob = await toGrayscale(p.blob);
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `photo-${p.shot}.${blob.type.split("/")[1]}`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 10_000);
        } catch {
            setTip("保存失败");
            setViewId("");
        }
    }
    const chosen = photos.filter(p => picked?.includes(p.id));

    function back() {
        if (ai) return setAi(false);
        if (viewId) { setConfirmDel(""); return setViewId(""); }
        if (picked) { setConfirmDel(""); return setPicked(null); }
        if (menu) return setMenu("");
        if (tag) { setTag(""); return setTab("sets"); }
        onClose();
    }

    return (
        <div className="ph">
            <style>{CSS}</style>
            {roleAlbum && <CharacterAlbum photos={photos} onClose={() => setRoleAlbum(false)} />}
            <div className="ph-top">
                <button type="button" className="pill glass" aria-label="返回" onClick={back}><ChevronLeft size={24} /></button>
                {!view && <div style={{ display: "flex", gap: 8 }}>
                    <label className="pill glass" aria-label="导入照片" style={{ cursor: "pointer" }}><Plus size={22} /><input type="file" accept="image/*" multiple hidden onChange={e => { add(e.target.files); e.target.value = ""; }} /></label>
                    <button type="button" className="pill glass" aria-label="角色相册分组" onClick={() => setRoleAlbum(true)}><Users size={20} /></button>
                    <button type="button" className="pill glass" aria-label="AI 生图" onClick={() => void openAi()}><Sparkles size={20} /></button>
                    <button type="button" className="pill glass" onClick={() => { setPicked(picked ? null : []); setTab("lib"); setConfirmDel(""); }}>{picked ? "取消" : "选择"}</button>
                    <button type="button" className="pill glass" onClick={() => setMenu(menu ? "" : "filter")}>筛选</button>
                </div>}
            </div>

            <div className="ph-scroll">
                {tip && <p role="status" style={{ textAlign: "center" }}>{tip}</p>}
                {tab === "lib" && tag && <button type="button" className="pill glass" style={{ margin: "0 0 10px 16px" }} aria-label="退出相簿" onClick={() => setTag("")}>相簿：{tag} ×</button>}
                {tab === "sets" && albums.length > 0 && <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 10, padding: "0 16px 12px" }}>
                    {albums.map(a => <button type="button" key={a.name} style={{ minWidth: 0, padding: 0, textAlign: "left" }} onClick={() => { setTag(a.name); setFilter("all"); setQuery(null); setTab("lib"); }}>
                        <span style={{ display: "block", aspectRatio: "1", overflow: "hidden", borderRadius: 14 }}><img src={a.cover.url} alt="" style={gray(a.cover)} /></span>
                        <b style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 13 }}>{a.name}</b>
                        <small style={{ opacity: 0.55 }}>{a.count}</small>
                    </button>)}
                </div>}
                {!shown.length && <p style={{ textAlign: "center", opacity: 0.5, marginTop: 80 }}>{filter === "shared" ? "还没有别人分享的照片" : photos.length ? "没有符合条件的照片" : "点右上角 + 导入照片"}</p>}
                {tab === "lib" ? (
                    <div className="ph-grid">{shown.map(p => <button type="button" key={p.id} aria-label={picked ? "选择照片" : "查看照片"} aria-pressed={picked?.includes(p.id)} style={{ position: "relative" }} onClick={() => picked ? setPicked(picked.includes(p.id) ? picked.filter(x => x !== p.id) : [...picked, p.id]) : setViewId(p.id)}><img src={p.url} alt="" style={{ ...gray(p), opacity: picked?.includes(p.id) ? 0.6 : 1 }} />{picked?.includes(p.id) && <Check size={18} style={{ position: "absolute", right: 4, bottom: 4, background: "#007aff", color: "#fff", borderRadius: 99 }} />}</button>)}</div>
                ) : shown.length > 0 && (
                    <>
                        <button type="button" className="pill glass" style={{ marginLeft: 16 }} onClick={() => setMenu("wall")}>样式：{WALLS[wall]} <ChevronDown size={16} /></button>
                        <div className={`wall w${wall}`}>
                            {wall === 2
                                ? Array.from({ length: 25 }, (_, i) => { const k = HEART.indexOf(i), p = shown[k % shown.length]; return <div key={i}>{k >= 0 && <img src={p.url} alt="" style={gray(p)} />}</div>; })
                                : shown.slice(-9).map(p => <div key={p.id}><img src={p.url} alt="" style={gray(p)} /></div>)}
                        </div>
                    </>
                )}
            </div>

            {menu && <div style={{ position: "absolute", inset: 0, zIndex: 5 }} onClick={() => setMenu("")} />}
            {menu === "wall" && (
                <div className="menu glass" style={{ top: "22%" }}>
                    {WALLS.map((name, i) => <button type="button" key={name} className="row" onClick={() => { setWall(i); setMenu(""); }}><span style={{ width: 18 }}>{wall === i && <Check size={18} />}</span>{name}</button>)}
                </div>
            )}
            {menu === "filter" && (
                <div className="menu glass">
                    <div style={{ display: "flex", gap: 6 }}>
                        {([["added", "添加日期", Clock], ["shot", "拍摄日期", Camera]] as const).map(([id, name, Icon]) => <button type="button" key={id} className={`seg ${sort === id ? "on" : ""}`} onClick={() => setSort(id)}><Icon size={22} />{name}</button>)}
                    </div>
                    <div style={{ borderTop: "1px solid #8883", margin: "10px 14px 0", padding: "10px 0 2px", fontSize: 13, opacity: 0.55 }}>筛选：</div>
                    {FILTERS.map(([id, name, Icon]) => <button type="button" key={id} className={`row ${filter === id ? "on" : ""}`} style={{ borderRadius: 16 }} onClick={() => setFilter(id)}><Icon size={20} />{name}</button>)}
                    <button type="button" className="row" onClick={() => setTagsOpen(!tagsOpen)}><Tag size={20} /><span style={{ flex: 1 }}><b>关键词</b><small style={{ display: "block", opacity: 0.55 }}>{tag || "全部"}</small></span><ChevronDown size={18} /></button>
                    {tagsOpen && ["", ...tags].map(t => <button type="button" key={t} className="row" onClick={() => setTag(t)}><span style={{ width: 20 }}>{tag === t && <Check size={18} />}</span>{t || "全部"}</button>)}
                </div>
            )}

            {picked && !view && <div className="ph-bottom" style={{ justifyContent: "center", gap: 8, flexWrap: "wrap" }}>
                <input className="pill glass" style={{ width: 130, color: "inherit", border: 0 }} placeholder="加入相簿/关键词" value={keyword} onChange={e => setKeyword(e.target.value)} />
                <button type="button" className="pill glass" disabled={!chosen.length || !keyword.trim()} onClick={() => { addTag(chosen); setPicked(null); }}>添加</button>
                <button type="button" className="pill glass" disabled={!chosen.length} onClick={() => { if (confirmDel !== "batch") return setConfirmDel("batch"); remove(picked); setPicked(null); }}>{confirmDel === "batch" ? `确认删除 ${chosen.length} 张` : <Trash2 size={20} />}</button>
            </div>}

            {!view && !picked && <div className="ph-bottom">
                <div className="glass" style={{ display: "flex", borderRadius: 999, padding: 4 }}>
                    {([["lib", "图库", Images], ["sets", "精选集", Layers]] as const).map(([id, name, Icon]) => <button type="button" key={id} className={`tab ${tab === id ? "on" : ""}`} onClick={() => setTab(id)}><Icon size={24} />{name}</button>)}
                </div>
                {query === null
                    ? <button type="button" className="pill glass" style={{ height: 56, minWidth: 56 }} aria-label="搜索" onClick={() => setQuery("")}><Search size={24} /></button>
                    : <input autoFocus className="pill glass" style={{ width: 130, border: 0, color: "inherit" }} placeholder="关键词/日期" value={query} onChange={e => setQuery(e.target.value)} onBlur={() => !query && setQuery(null)} />}
            </div>}

            {view && (
                <div style={{ position: "absolute", inset: 0, zIndex: 3, background: "var(--c-bg,#fff)", display: "flex", flexDirection: "column", justifyContent: "center" }}
                    onTouchStart={e => { touchX.current = e.touches[0].clientX; }}
                    onTouchEnd={e => { const d = e.changedTouches[0].clientX - touchX.current; if (Math.abs(d) > 60) step(d < 0 ? 1 : -1); }}>
                    <img src={view.url} alt="" style={{ ...gray(view), objectFit: "contain", maxHeight: "55%" }} />
                    <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 12, marginTop: 12 }}>
                        <button type="button" className="pill" aria-label="上一张" disabled={index <= 0} style={{ opacity: index <= 0 ? 0.3 : 1 }} onClick={() => step(-1)}><ChevronLeft size={20} /></button>
                        <small>{new Date(view.shot).toLocaleDateString("zh-CN")}　{index + 1}/{shown.length}</small>
                        <button type="button" className="pill" aria-label="下一张" disabled={index >= shown.length - 1} style={{ opacity: index >= shown.length - 1 ? 0.3 : 1 }} onClick={() => step(1)}><ChevronRight size={20} /></button>
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 6, padding: "0 16px" }}>
                        {view.tags.map(t => <button type="button" key={t} className="pill glass" aria-label={`移除关键词${t}`} onClick={() => put({ ...view, tags: view.tags.filter(x => x !== t) })}>{t} ×</button>)}
                        <input className="pill glass" style={{ width: 140, border: 0, color: "inherit" }} placeholder="添加关键词" value={keyword} onChange={e => setKeyword(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) addTag([view]); }} />
                    </div>
                    {view.prompt && <div style={{ textAlign: "center", padding: "10px 24px 0", fontSize: 13 }}>
                        <div style={{ opacity: 0.6, maxHeight: 40, overflowY: "auto" }}>{view.prompt}</div>
                        <button type="button" className="pill glass" style={{ margin: "8px auto 0" }} onClick={() => void openAi(view.prompt)}>用这段描述再生成</button>
                    </div>}
                    <div className="ph-bottom" style={{ justifyContent: "center", gap: 8 }}>
                        <button type="button" className="pill glass" aria-label="收藏" onClick={() => put({ ...view, fav: !view.fav })}><Heart size={20} fill={view.fav ? "currentColor" : "none"} /></button>
                        <button type="button" className="pill glass" onClick={() => put({ ...view, edited: !view.tags.includes("黑白"), tags: view.tags.includes("黑白") ? view.tags.filter(t => t !== "黑白") : [...view.tags, "黑白"] })}>黑白</button>
                        <button type="button" className="pill glass" aria-label="评分" onClick={() => put({ ...view, rating: ((view.rating || 0) + 1) % 6 })}><Star size={18} />{view.rating || ""}</button>
                        <a className="pill glass" aria-label="保存到本机" href={view.url} download={`photo-${view.shot}.${view.blob.type.split("/")[1] || "jpg"}`} onClick={e => { if (!view.tags.includes("黑白")) return; e.preventDefault(); void saveGray(view); }}><Download size={20} /></a>
                        <button type="button" className="pill glass" aria-label="删除" onClick={() => { if (confirmDel !== view.id) return setConfirmDel(view.id); const next = shown[index + 1] || shown[index - 1]; remove([view.id]); setViewId(next?.id || ""); }}>{confirmDel === view.id ? "确认删除" : <Trash2 size={20} />}</button>
                    </div>
                </div>
            )}

            {ai && <>
                <div style={{ position: "absolute", inset: 0, zIndex: 7, background: "#0006" }} onClick={() => setAi(false)} />
                <div style={{ position: "absolute", zIndex: 8, left: 0, right: 0, bottom: 0, maxHeight: "80%", overflowY: "auto", background: "var(--c-bg,#fff)", borderRadius: "24px 24px 0 0", padding: "16px 16px calc(env(safe-area-inset-bottom) + 16px)", display: "flex", flexDirection: "column", gap: 10 }}>
                    <b>AI 生图</b>
                    <textarea aria-label="画面描述" rows={4} placeholder="想要什么画面？例如：傍晚海边，一只橘猫看着夕阳" value={prompt} onChange={e => setPrompt(e.target.value)} style={{ padding: 12, borderRadius: 14, border: 0, background: "#8881", color: "inherit", resize: "none" }} />
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        {STYLES.map(s => <button type="button" key={s} className="pill glass" aria-pressed={style === s} style={style === s ? { background: "#007aff", color: "#fff" } : undefined} onClick={() => setStyle(style === s ? "" : s)}>{s}</button>)}
                    </div>
                    {roles.length > 0 && <label style={{ display: "flex", alignItems: "center", gap: 8 }}>参考角色形象
                        <select value={roleId} onChange={e => setRoleId(e.target.value)} style={{ flex: 1, minWidth: 0, padding: 8, borderRadius: 10, background: "#8881", color: "inherit" }}>
                            <option value="">不使用</option>
                            {roles.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                    </label>}
                    {aiTip && <div role="status" style={{ fontSize: 13 }}>{aiTip}</div>}
                    <button type="button" className="pill" disabled={!busy && !prompt.trim()} style={{ background: "#007aff", color: "#fff", opacity: !busy && !prompt.trim() ? 0.4 : 1 }} onClick={() => busy ? abort.current?.abort() : void generate()}>{busy ? "取消生成" : "生成图片"}</button>
                </div>
            </>}
        </div>
    );
}
