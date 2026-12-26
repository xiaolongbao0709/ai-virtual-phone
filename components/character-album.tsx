"use client";

import { useEffect, useState } from "react";
import { loadCharacters } from "@/lib/character-storage";
import { describeMedia } from "@/lib/album-describe";
import { toGrayscale } from "@/lib/grayscale";
import { addAlbumItem, loadAlbum, removeAlbumItem, setAlbumNote, type AlbumItem } from "@/lib/character-album";

export function CharacterAlbum({ photos, onClose }: { photos: { id: string; blob: Blob; url?: string; tags: string[] }[]; onClose: () => void }) {
    const [roles] = useState(() => loadCharacters());
    const [roleId, setRoleId] = useState(() => roles[0]?.id || "");
    const [items, setItems] = useState<AlbumItem[]>([]);
    const [message, setMessage] = useState("");
    const [interval, setFrameInterval] = useState(1);
    const [openId, setOpenId] = useState("");
    const [picking, setPicking] = useState(false);
    const [confirmId, setConfirmId] = useState("");
    const mine = items.filter(i => i.characterId === roleId);
    const current = mine.find(i => i.id === openId);

    const refresh = () => loadAlbum().then(setItems).catch(() => setMessage("读取失败"));
    useEffect(() => { void refresh(); }, []);

    const recognize = async (item: AlbumItem) => {
        setMessage("角色正在看 / 听…");
        try {
            const blob = await (await fetch(item.url)).blob();
            await setAlbumNote(item, await describeMedia(item.characterId, blob, interval));
            await refresh();
            setMessage("记住了");
        } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    };

    const add = async (name: string, blob: Blob) => {
        if (!roleId) return;
        const label = window.prompt("给它起个名字（角色靠名字判断该发什么）", name);
        if (label === null) return;
        try { await addAlbumItem(roleId, label, blob); await refresh(); setMessage("已添加"); }
        catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
    };

    const tile = "relative aspect-square overflow-hidden rounded-md bg-white/10";
    const action = "flex-1 rounded-lg bg-white/10 py-2.5";

    return (
        <div className="absolute inset-0 z-[200] flex flex-col bg-neutral-900 text-sm text-white">
            <div className="flex-1 space-y-3 overflow-y-auto p-4 pt-12">
                <div className="flex justify-between"><b>角色相册分组</b><button type="button" onClick={onClose}>完成</button></div>
                <select value={roleId} onChange={(e) => { setRoleId(e.target.value); setMessage(""); }} className="w-full rounded-lg bg-white/10 p-2 text-white">
                    {roles.map(r => <option key={r.id} value={r.id} className="text-black">{r.name}</option>)}
                </select>
                <div className="flex gap-2">
                    <label className="flex-1 cursor-pointer rounded-lg bg-blue-600 py-2 text-center">
                        上传文件
                        <input type="file" accept="image/*,video/*,audio/*" hidden onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = "";
                            if (file) void add(file.name, file);
                        }} />
                    </label>
                    {photos.length > 0 && <button type="button" className={action} onClick={() => setPicking(!picking)}>{picking ? "收起照片" : "从照片里选"}</button>}
                </div>
                {message && <p role="status" className="text-xs opacity-70">{message}</p>}
                {picking && (
                    <div className="grid max-h-48 grid-cols-6 gap-1 overflow-y-auto rounded-lg bg-white/5 p-1">
                        {photos.map(p => (
                            <button key={p.id} type="button" className={tile} onClick={() => void (p.tags.includes("黑白") ? toGrayscale(p.blob) : Promise.resolve(p.blob)).then(blob => add("照片", blob)).catch(() => setMessage("添加失败"))}>
                                <img src={p.url || ""} alt="添加这张照片" className={`h-full w-full object-cover ${p.tags.includes("黑白") ? "grayscale" : ""}`} />
                            </button>
                        ))}
                    </div>
                )}
                {!mine.length && <p className="py-8 text-center opacity-50">这个角色还没有内容</p>}
                <div className="grid grid-cols-5 gap-2">
                    {mine.map(item => (
                        <button key={item.id} type="button" className="min-w-0" onClick={() => { setOpenId(item.id); setMessage(""); setConfirmId(""); }}>
                            <span className={`${tile} flex items-center justify-center text-xl`}>
                                {item.type === "image" && <img src={item.url} alt="" className="h-full w-full object-cover" />}
                                {item.type === "video" && <><video src={item.url} muted playsInline preload="metadata" className="h-full w-full object-cover" /><span className="absolute">▶</span></>}
                                {item.type === "audio" && "♪"}
                                {item.note && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-green-400" />}
                            </span>
                            <span className="mt-1 block truncate text-[11px] opacity-70">{item.name}</span>
                        </button>
                    ))}
                </div>
            </div>
            {current && (
                <div className="absolute inset-0 z-10 flex items-end bg-black/60" onClick={() => setOpenId("")}>
                    <div role="dialog" aria-label={current.name} className="max-h-[85%] w-full space-y-3 overflow-y-auto rounded-t-2xl bg-neutral-800 p-4 pb-8" onClick={(e) => e.stopPropagation()}>
                        <div className="flex justify-between gap-2"><b className="truncate">{current.name}</b><button type="button" onClick={() => setOpenId("")}>关闭</button></div>
                        {/* 长图在这里可以上下滑动看全 */}
                        {current.type === "image" && <div className="max-h-64 overflow-auto rounded-lg bg-black"><img src={current.url} alt="" className="h-auto w-full" /></div>}
                        {current.type === "video" && <video key={current.id} src={current.url} controls playsInline className="max-h-64 w-full rounded-lg bg-black" />}
                        {current.type === "audio" && <audio key={current.id} src={current.url} controls className="w-full" />}
                        {current.note && <p className="max-h-32 overflow-y-auto text-xs opacity-70">{current.note}</p>}
                        {message && <p role="status" className="text-xs text-blue-300">{message}</p>}
                        {current.type === "video" && (
                            <label className="flex items-center justify-between gap-2">
                                视频抽帧频率
                                <select value={interval} onChange={(e) => setFrameInterval(Number(e.target.value))} className="rounded bg-white/10 p-2 text-white">
                                    {[0.25, 0.5, 1, 2, 5].map(s => <option key={s} value={s} className="text-black">每 {s} 秒 1 帧</option>)}
                                </select>
                            </label>
                        )}
                        <div className="flex gap-2">
                            <button type="button" className="flex-1 rounded-lg bg-blue-600 py-2.5" onClick={() => void recognize(current)}>看/听一遍</button>
                            <button type="button" className={action} onClick={() => {
                                const note = window.prompt("内容描述", current.note || "");
                                if (note !== null) void setAlbumNote(current, note).then(refresh);
                            }}>改描述</button>
                            <button type="button" className={`${action} text-red-400`} onClick={() => { if (confirmId !== current.id) return setConfirmId(current.id); setOpenId(""); void removeAlbumItem(current.id).then(refresh); }}>{confirmId === current.id ? "确认移除" : "移除"}</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
