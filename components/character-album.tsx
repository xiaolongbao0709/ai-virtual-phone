"use client";

import { useEffect, useState } from "react";
import { loadCharacters } from "@/lib/character-storage";
import { describeMedia } from "@/lib/album-describe";
import { addAlbumItem, loadAlbum, removeAlbumItem, setAlbumNote, type AlbumItem } from "@/lib/character-album";

export function CharacterAlbum({ photos, onClose }: { photos: { id: string; blob: Blob; url?: string }[]; onClose: () => void }) {
    const [roles] = useState(() => loadCharacters());
    const [roleId, setRoleId] = useState(() => roles[0]?.id || "");
    const [items, setItems] = useState<AlbumItem[]>([]);
    const [message, setMessage] = useState("");
    const [interval, setFrameInterval] = useState(1);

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

    return (
        <div className="absolute inset-0 z-[200] flex flex-col gap-3 overflow-y-auto bg-neutral-900 p-4 pt-12 text-sm text-white">
            <div className="flex justify-between"><b>角色相册分组</b><button type="button" onClick={onClose}>完成</button></div>
            <select value={roleId} onChange={(e) => setRoleId(e.target.value)} className="rounded bg-white/10 p-2 text-white">
                {roles.map(r => <option key={r.id} value={r.id} className="text-black">{r.name}</option>)}
            </select>
            <label className="rounded-lg bg-blue-600 py-2 text-center">
                上传图片 / 视频 / 音频
                <input type="file" accept="image/*,video/*,audio/*" hidden onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void add(file.name, file);
                }} />
            </label>
            <label className="flex items-center justify-between gap-2">
                视频抽帧频率
                <select value={interval} onChange={(e) => setFrameInterval(Number(e.target.value))} className="rounded bg-white/10 p-2 text-white">
                    {[0.25, 0.5, 1, 2, 5].map(s => <option key={s} value={s} className="text-black">每 {s} 秒 1 帧</option>)}
                </select>
            </label>
            {message && <span>{message}</span>}
            {items.filter(i => i.characterId === roleId).map(item => (
                <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/10 p-2">
                    {item.type === "image" && <img src={item.url} alt="" className="h-12 w-12 shrink-0 rounded object-cover" />}
                    {item.type === "video" && <video src={item.url} muted playsInline preload="metadata" controls className="h-24 w-32 shrink-0 rounded bg-black object-contain" />}
                    {item.type === "audio" && <audio src={item.url} controls preload="metadata" className="w-full" />}
                    <span className="flex-1 truncate">{item.name}</span>
                    <button type="button" onClick={() => void removeAlbumItem(item.id).then(refresh)}>移除</button>
                    <button type="button" onClick={() => void recognize(item)}>看/听一遍</button>
                    <button type="button" onClick={() => {
                        const note = window.prompt("内容描述", item.note || "");
                        if (note !== null) void setAlbumNote(item, note).then(refresh);
                    }}>改描述</button>
                    {item.note && <p className="w-full text-xs opacity-70">{item.note}</p>}
                </div>
            ))}
            {photos.length > 0 && <span>从相册里选：</span>}
            <div className="grid grid-cols-4 gap-1">
                {photos.map(p => (
                    <button key={p.id} type="button" onClick={() => void add("照片", p.blob)}>
                        <img src={p.url || ""} alt="" className="aspect-square w-full object-cover" />
                    </button>
                ))}
            </div>
        </div>
    );
}
