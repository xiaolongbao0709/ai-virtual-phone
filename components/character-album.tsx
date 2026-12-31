"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Download, Film, Grid3x3, Image as ImageIcon, Images, Music, Plus, Search, Trash2 } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import { describeMedia } from "@/lib/album-describe";
import { loadAlbumApi, saveAlbumApi, type AlbumApiSetting } from "@/lib/album-api";
import { loadApiConfigs } from "@/lib/settings-storage";
import { listSttOptions } from "@/lib/stt-cloud";
import { toGrayscale } from "@/lib/grayscale";
import { addAlbumItem, loadAlbum, removeAlbumItem, setAlbumNote, type AlbumItem } from "@/lib/character-album";

type Photo = { id: string; blob: Blob; url?: string; tags: string[] };

const TABS = [["all", "全部", Grid3x3], ["image", "图片", ImageIcon], ["video", "视频", Film], ["audio", "音频", Music]] as const;
const center = { display: "flex", alignItems: "center", justifyContent: "center" } as const;
const badge = { position: "absolute", right: 4, bottom: 4, background: "#007aff", color: "#fff", borderRadius: 99 } as const;

// 样式沿用相册（photo-app.tsx 里的 .ph 系列），所以本组件只能放在 .ph 里面
export function CharacterAlbum({ photos, onClose }: { photos: Photo[]; onClose: () => void }) {
    const [roles] = useState(() => loadCharacters());
    const [roleId, setRoleId] = useState(() => roles[0]?.id || "");
    const [items, setItems] = useState<AlbumItem[]>([]);
    const [message, setMessage] = useState("");
    const [interval, setFrameInterval] = useState(1);
    const [tab, setTab] = useState<(typeof TABS)[number][0]>("all");
    const [query, setQuery] = useState<string | null>(null);
    const [openId, setOpenId] = useState("");
    const [picking, setPicking] = useState(false);
    const [chosen, setChosen] = useState<string[]>([]); // 「从照片选」里勾中的
    const [picked, setPicked] = useState<string[] | null>(null); // 非 null 即多选模式
    const [confirmId, setConfirmId] = useState("");
    const [busy, setBusy] = useState(false);
    const touchX = useRef(0);
    const [apis] = useState(() => loadApiConfigs());
    const [sttOptions] = useState(() => listSttOptions());
    const [api, setApi] = useState<AlbumApiSetting>({});
    useEffect(() => { setApi(loadAlbumApi(roleId)); }, [roleId]);
    const changeApi = (patch: AlbumApiSetting) => { const next = { ...api, ...patch }; setApi(next); saveAlbumApi(roleId, next); };
    const field = { padding: 8, borderRadius: 10, border: 0, background: "#8881", color: "inherit", minWidth: 0 } as const;

    const shown = items.filter(i => i.characterId === roleId && (tab === "all" || i.type === tab) && (!query || `${i.name} ${i.note || ""}`.includes(query)));
    const index = shown.findIndex(i => i.id === openId);
    const current = items.find(i => i.id === openId);

    const fail = (e: unknown) => setMessage(e instanceof Error ? e.message : String(e));
    const refresh = () => loadAlbum().then(setItems).catch(() => setMessage("读取失败"));
    useEffect(() => { void refresh(); }, []);

    const open = (id: string) => { setOpenId(id); setMessage(""); setConfirmId(""); };
    const step = (d: number) => { const next = shown[index + d]; if (next) open(next.id); };
    function back() {
        if (openId) return open("");
        if (picked) { setConfirmId(""); return setPicked(null); }
        onClose();
    }

    // 逐个起名、逐个写入；某个失败不影响后面的
    async function add(list: { name: string; load: () => Promise<Blob> }[]) {
        if (!roleId || busy) return;
        setBusy(true);
        let done = 0;
        const errors: string[] = [];
        for (const file of list) {
            const label = window.prompt("给它起个名字（角色靠名字判断该发什么）", file.name);
            if (label === null) continue;
            setMessage(`正在添加 ${file.name}…大文件要等一会儿，请别关闭`);
            try { await addAlbumItem(roleId, label, await file.load()); done++; }
            catch (e) { errors.push(`${file.name}：${e instanceof Error ? e.message : String(e)}`); }
        }
        await refresh();
        setMessage([done ? `已添加 ${done} 个` : "", ...errors].filter(Boolean).join("；"));
        setBusy(false);
    }

    function addChosen() {
        const list = photos.filter(p => chosen.includes(p.id)).map(p => ({ name: "照片", load: () => p.tags.includes("黑白") ? toGrayscale(p.blob) : Promise.resolve(p.blob) }));
        setPicking(false); setChosen([]);
        void add(list);
    }

    async function recognize(item: AlbumItem) {
        setBusy(true); setMessage("角色正在看 / 听…");
        try {
            const blob = await (await fetch(item.url)).blob();
            let transcript: string | undefined;
            const note = await describeMedia(item.characterId, blob, interval, { onProgress: setMessage, onTranscript: text => { transcript = text; } });
            await setAlbumNote(item, note, transcript ?? "");
            await refresh();
            setMessage("记住了");
        } catch (e) { fail(e); }
        setBusy(false);
    }

    async function remove(ids: string[]) {
        try { for (const id of ids) await removeAlbumItem(id); }
        catch (e) { fail(e); }
        setConfirmId("");
        await refresh();
    }

    // data: 地址太长时浏览器可能下载不了，先转成 blob 地址
    async function save(item: AlbumItem) {
        try {
            const blob = await (await fetch(item.url)).blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `${item.name}.${blob.type.split("/")[1] || "bin"}`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 10_000);
        } catch (e) { fail(e); }
    }

    return (
        <div className="ph-role" style={{ position: "absolute", inset: 0, zIndex: 10, background: "var(--c-bg,#fff)" }}>
            <div className="ph-top" inert={picking}>
                <button type="button" className="pill glass" aria-label="返回" onClick={back}><ChevronLeft size={24} /></button>
                {!current && <div style={{ display: "flex", gap: 8 }}>
                    <label className="pill glass" role="button" tabIndex={0} aria-label="上传文件" onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); } }} style={{ cursor: "pointer" }}><Plus size={22} /><input type="file" accept="image/*,video/*,audio/*" multiple hidden disabled={busy || !roleId} onChange={e => {
                        const files = Array.from(e.target.files || []);
                        e.target.value = "";
                        void add(files.map(f => ({ name: f.name, load: async () => f })));
                    }} /></label>
                    {photos.length > 0 && <button type="button" className="pill glass" aria-label="从照片里选" onClick={() => { setPicked(null); setChosen([]); setPicking(true); }}><Images size={20} /></button>}
                    <button type="button" className="pill glass" onClick={() => { setPicked(picked ? null : []); setConfirmId(""); }}>{picked ? "取消" : "选择"}</button>
                </div>}
            </div>

            <div className="ph-scroll" inert={!!current || picking}>
                <h2 style={{ margin: "0 16px 8px", fontSize: 28, fontWeight: 700 }}>角色相册</h2>
                <div role="group" aria-label="选择角色" style={{ display: "flex", gap: 8, overflowX: "auto", padding: "4px 16px 12px" }}>
                    {roles.map(r => <button type="button" key={r.id} className="pill glass" aria-pressed={r.id === roleId} style={{ flexShrink: 0, ...(r.id === roleId ? { background: "#007aff", color: "#fff" } : {}) }} onClick={() => { setRoleId(r.id); setPicked(null); setMessage(""); }}>{r.name}</button>)}
                </div>
                {roleId && <details style={{ margin: "0 16px 12px", padding: "10px 14px", borderRadius: 14, background: "#8881", fontSize: 13 }}>
                    <summary style={{ cursor: "pointer" }}>识别接口（这个角色的相册）</summary>
                    <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingTop: 8 }}>
                        <label>语音识别接口
                            <select value={api.sttConfigId || ""} onChange={e => changeApi({ sttConfigId: e.target.value || undefined })} style={{ ...field, width: "100%" }}>
                                <option value="">不单独设置（让聊天模型听）</option>
                                {sttOptions.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                            </select>
                        </label>
                        {!sttOptions.length && <small style={{ opacity: 0.6 }}>还没有可用的语音识别接口，请先在设置的语音配置里添加 OpenAI / SiliconFlow / Deepgram 并开启语音识别</small>}
                        <label>图文描述接口
                            <select value={api.visionConfigId || ""} onChange={e => changeApi({ visionConfigId: e.target.value || undefined })} style={{ ...field, width: "100%" }}>
                                <option value="">跟随聊天模型</option>
                                {apis.map(c => <option key={c.id} value={c.id}>{c.name || c.provider}</option>)}
                            </select>
                        </label>
                    </div>
                </details>}
                {message && <p role="status" style={{ textAlign: "center", fontSize: 13, padding: "0 16px 8px" }}>{message}</p>}
                {!shown.length && <p style={{ textAlign: "center", opacity: 0.5, marginTop: 80 }}>{!roles.length ? "还没有角色" : query || tab !== "all" ? "没有符合条件的内容" : "点右上角 + 上传内容"}</p>}
                <div className="ph-grid">
                    {shown.map(item => (
                        <button type="button" key={item.id} aria-label={item.name} aria-pressed={picked?.includes(item.id)} style={{ ...center, position: "relative", overflow: "hidden", background: "#8882" }}
                            onClick={() => picked ? setPicked(picked.includes(item.id) ? picked.filter(x => x !== item.id) : [...picked, item.id]) : open(item.id)}>
                            {item.type === "image" && <img src={item.url} alt="" />}
                            {item.type === "video" && <><video src={item.url} muted playsInline preload="metadata" style={{ width: "100%", height: "100%", objectFit: "cover" }} /><Film size={14} color="#fff" style={{ position: "absolute", left: 4, bottom: 4 }} /></>}
                            {item.type === "audio" && <span style={{ ...center, flexDirection: "column", gap: 4, fontSize: 11, maxWidth: "90%" }}><Music size={22} /><span style={{ maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.name}</span></span>}
                            {item.note && <span style={{ position: "absolute", right: 4, top: 4, width: 8, height: 8, borderRadius: 99, background: "#34c759" }} />}
                            {picked?.includes(item.id) && <Check size={18} style={badge} />}
                        </button>
                    ))}
                </div>
            </div>

            {picked && !current && <div inert={picking} className="ph-bottom" style={{ justifyContent: "center" }}>
                <button type="button" className="pill glass" aria-label={confirmId === "batch" ? `确认移除 ${picked.length} 个` : "移除所选"} disabled={!picked.length} style={{ opacity: picked.length ? 1 : 0.4 }} onClick={() => { if (confirmId !== "batch") return setConfirmId("batch"); void remove(picked); setPicked(null); }}>{confirmId === "batch" ? `确认移除 ${picked.length} 个` : <Trash2 size={20} />}</button>
            </div>}

            {!current && !picked && <div inert={picking} className="ph-bottom" style={{ gap: 8 }}>
                <div className="glass" style={{ display: "flex", borderRadius: 999, padding: 4, minWidth: 0 }}>
                    {TABS.map(([id, name, Icon]) => <button type="button" key={id} className={`tab ${tab === id ? "on" : ""}`} style={{ width: 58 }} aria-pressed={tab === id} onClick={() => setTab(id)}><Icon size={22} />{name}</button>)}
                </div>
                {query === null
                    ? <button type="button" className="pill glass" style={{ height: 56, minWidth: 56 }} aria-label="搜索" onClick={() => setQuery("")}><Search size={24} /></button>
                    : <input autoFocus className="pill glass" style={{ width: 90, border: 0, color: "inherit" }} placeholder="名称/内容" value={query} onChange={e => setQuery(e.target.value)} onBlur={() => !query && setQuery(null)} />}
            </div>}

            {current && (
                <div style={{ position: "absolute", inset: 0, zIndex: 3, background: "var(--c-bg,#fff)", display: "flex", flexDirection: "column", justifyContent: "center" }}
                    onTouchStart={e => { touchX.current = e.touches[0].clientX; }}
                    onTouchEnd={e => { if ((e.target as HTMLElement).closest("video,audio")) return; const d = e.changedTouches[0].clientX - touchX.current; if (Math.abs(d) > 60) step(d < 0 ? 1 : -1); }}>
                    <b style={{ textAlign: "center", padding: "0 24px 8px" }}>{current.name}</b>
                    {/* 长图在这里可以上下滑动看全 */}
                    {current.type === "image" && <div style={{ maxHeight: "50%", overflowY: "auto" }}><img src={current.url} alt="" style={{ height: "auto" }} /></div>}
                    {current.type === "video" && <video key={current.id} src={current.url} controls playsInline style={{ width: "100%", maxHeight: "50%" }} />}
                    {current.type === "audio" && <audio key={current.id} src={current.url} controls style={{ margin: "0 16px" }} />}
                    <div style={{ ...center, gap: 12, marginTop: 12 }}>
                        <button type="button" className="pill" aria-label="上一个" disabled={index <= 0} style={{ opacity: index <= 0 ? 0.3 : 1 }} onClick={() => step(-1)}><ChevronLeft size={20} /></button>
                        <small>{index + 1}/{shown.length}</small>
                        <button type="button" className="pill" aria-label="下一个" disabled={index >= shown.length - 1} style={{ opacity: index >= shown.length - 1 ? 0.3 : 1 }} onClick={() => step(1)}><ChevronRight size={20} /></button>
                    </div>
                    {current.note && <p style={{ maxHeight: 80, overflowY: "auto", textAlign: "center", fontSize: 13, opacity: 0.6, padding: "0 24px" }}>{current.note}</p>}
                    {current.transcript && <details style={{ fontSize: 13, padding: "0 24px 8px" }}>
                        <summary style={{ textAlign: "center", cursor: "pointer" }}>声音原文</summary>
                        <p style={{ maxHeight: 160, overflowY: "auto", whiteSpace: "pre-wrap" }}>{current.transcript}</p>
                    </details>}
                    {message && <p role="status" style={{ textAlign: "center", fontSize: 13, color: "#007aff" }}>{message}</p>}
                    {current.type === "video" && <label style={{ ...center, gap: 8, fontSize: 13 }}>抽帧频率
                        <select value={interval} onChange={e => setFrameInterval(Number(e.target.value))} style={{ padding: 8, borderRadius: 10, background: "#8881", color: "inherit" }}>
                            {[0.25, 0.5, 1, 2, 5].map(s => <option key={s} value={s}>每 {s} 秒 1 帧</option>)}
                        </select>
                    </label>}
                    <div className="ph-bottom" style={{ justifyContent: "center", gap: 8 }}>
                        <button type="button" className="pill glass" disabled={busy} onClick={() => void recognize(current)}>看/听一遍</button>
                        <button type="button" className="pill glass" onClick={() => { const note = window.prompt("内容描述", current.note || ""); if (note !== null) void setAlbumNote(current, note).then(refresh).catch(fail); }}>改描述</button>
                        <button type="button" className="pill glass" aria-label="保存到本机" onClick={() => void save(current)}><Download size={20} /></button>
                        <button type="button" className="pill glass" aria-label={confirmId === current.id ? "确认移除" : "移除"} onClick={() => { if (confirmId !== current.id) return setConfirmId(current.id); const next = shown[index + 1] || shown[index - 1]; setOpenId(next?.id || ""); void remove([current.id]); }}>{confirmId === current.id ? "确认移除" : <Trash2 size={20} />}</button>
                    </div>
                </div>
            )}

            {picking && <>
                <div style={{ position: "absolute", inset: 0, zIndex: 7, background: "#0003" }} onClick={() => setPicking(false)} />
                <div style={{ position: "absolute", zIndex: 8, left: 0, right: 0, bottom: 0, maxHeight: "70%", display: "flex", flexDirection: "column", gap: 10, background: "var(--c-bg,#fff)", borderRadius: "24px 24px 0 0", padding: "16px 0 calc(env(safe-area-inset-bottom) + 16px)" }}>
                    <b style={{ padding: "0 16px" }}>从照片里选</b>
                    <div style={{ overflowY: "auto", minHeight: 0 }}>
                        <div className="ph-grid">{photos.map((p, n) => <button type="button" key={p.id} aria-label={`照片 ${n + 1}`} aria-pressed={chosen.includes(p.id)} style={{ position: "relative" }} onClick={() => setChosen(chosen.includes(p.id) ? chosen.filter(x => x !== p.id) : [...chosen, p.id])}>
                            <img src={p.url || ""} alt="" style={{ filter: p.tags.includes("黑白") ? "grayscale(1)" : "none", opacity: chosen.includes(p.id) ? 0.6 : 1 }} />
                            {chosen.includes(p.id) && <Check size={18} style={badge} />}
                        </button>)}</div>
                    </div>
                    <button type="button" className="pill" disabled={!chosen.length || busy} style={{ margin: "0 16px", background: "#007aff", color: "#fff", opacity: chosen.length ? 1 : 0.4 }} onClick={addChosen}>添加 {chosen.length} 张</button>
                </div>
            </>}
        </div>
    );
}
