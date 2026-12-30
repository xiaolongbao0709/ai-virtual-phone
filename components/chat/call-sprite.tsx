"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { loadVoiceConfigs } from "@/lib/settings-storage";

// 视频通话立绘：每个角色可存多张图和生成的视频，数据只在本机 IndexedDB
type Item = { id: string; blob?: Blob; url?: string; video?: boolean; mood?: string };
type Data = { items: Item[]; active: string; pending?: string };

function db<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
    return new Promise((resolve, reject) => {
        const open = indexedDB.open("call-sprites", 1);
        open.onupgradeneeded = () => { open.result.createObjectStore("s"); };
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const tx = open.result.transaction("s", mode);
            const req = run(tx.objectStore("s"));
            tx.oncomplete = () => { open.result.close(); resolve(req.result as T); };
            tx.onerror = () => reject(tx.error);
        };
    });
}

async function api(path: string, body: unknown) {
    const config = loadVoiceConfigs().find(c => c.provider === "SiliconFlow" && c.apiKey.trim());
    if (!config) throw new Error("请先在语音设置里添加 SiliconFlow 配置并填密钥");
    const res = await fetch(`https://api.siliconflow.cn/v1/video/${path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.apiKey.trim()}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`视频接口错误 ${res.status}: ${(await res.text()).slice(0, 150)}`);
    return res.json();
}

const toDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
});

// 按角色台词里的关键词判断情绪
const MOODS: Record<string, RegExp> = {
    开心: /哈哈|嘿嘿|开心|高兴|太好了|喜欢|笑/,
    生气: /生气|讨厌|可恶|烦死|哼|过分/,
    难过: /难过|伤心|呜|想哭|对不起|遗憾|失落/,
    害羞: /害羞|脸红|才不是|别这样|不好意思/,
    惊讶: /什么[？?!！]|真的吗|天哪|居然|竟然/,
};

export function CallSprite({ characterId, line = "", hidden = false, buttonSlot, onOpen }: { characterId: string; line?: string; hidden?: boolean; buttonSlot: HTMLElement | null; onOpen?: () => void }) {
    const [data, setData] = useState<Data>({ items: [], active: "" });
    const [open, setOpen] = useState(false);
    const [message, setMessage] = useState("");
    const [prompt, setPrompt] = useState("人物看着镜头自然眨眼、轻微呼吸和点头，镜头固定");
    const [src, setSrc] = useState("");
    const ref = useRef(data);

    const save = (next: Data) => {
        ref.current = next;
        setData(next);
        db("readwrite", s => s.put(next, characterId)).catch(() => setMessage("保存失败，可能是存储空间不足"));
    };

    useEffect(() => {
        db<Data | undefined>("readonly", s => s.get(characterId))
            .then(d => { if (d) { ref.current = d; setData(d); } })
            .catch(() => setMessage("读取立绘失败"));
    }, [characterId]);

    // 有匹配情绪的立绘就临时切过去，否则用手动选的那张
    const mood = Object.keys(MOODS).find(key => MOODS[key].test(line));
    const selected = data.items.find(i => i.id === data.active);
    const current = (selected && mood && data.items.find(i => i.mood === mood)) || selected;
    useEffect(() => {
        if (!current?.blob) { setSrc(current?.url || ""); return; }
        const url = URL.createObjectURL(current.blob);
        setSrc(url);
        return () => URL.revokeObjectURL(url);
    }, [current?.blob, current?.url]);

    // 有未完成的任务就轮询（退出通话后再进来会继续）
    useEffect(() => {
        const requestId = data.pending;
        if (!requestId) return;
        let stopped = false;
        let timer: ReturnType<typeof setTimeout>;
        const poll = async () => {
            try {
                const r = await api("status", { requestId });
                if (stopped) return;
                if (r.status === "Failed") {
                    setMessage(`生成失败：${r.reason || "未知原因"}`);
                    save({ ...ref.current, pending: undefined });
                    return;
                }
                const url: string | undefined = r.results?.videos?.[0]?.url;
                if (r.status === "Succeed" && url) {
                    // 链接会过期，尽量下载到本地；跨域下载失败则暂用链接
                    const blob = await fetch(url).then(x => x.ok ? x.blob() : undefined).catch(() => undefined);
                    if (stopped) return;
                    const item: Item = { id: requestId, video: true, ...(blob ? { blob } : { url }) };
                    save({ items: [...ref.current.items, item], active: item.id });
                    setMessage(blob ? "视频已生成" : "视频已生成，但没能保存到本地，链接过期后会失效");
                    return;
                }
                setMessage("视频生成中，通常要等几分钟…");
            } catch (e) {
                if (!stopped) setMessage(e instanceof Error ? e.message : String(e));
            }
            if (!stopped) timer = setTimeout(poll, 10_000);
        };
        poll();
        return () => { stopped = true; clearTimeout(timer); };
    }, [data.pending]);

    const generate = async () => {
        if (!selected?.blob || selected.video) { setMessage("请先选一张立绘图片"); return; }
        setMessage("正在提交…");
        try {
            const r = await api("submit", {
                model: "MiniMaxAI/MiniMax-H3", prompt, duration: 5, resolution: "480p",
                images: [{ url: await toDataUrl(selected.blob), role: "first_frame" }],
            });
            save({ ...ref.current, pending: r.requestId });
        } catch (e) {
            setMessage(e instanceof Error ? e.message : String(e));
        }
    };

    return (
        <>
            {src && !hidden && (
                <div className="absolute inset-0 z-[1] bg-black pointer-events-none">
                    {current?.video
                        ? <video src={src} autoPlay loop muted playsInline className="w-full h-full object-cover" />
                        : <img src={src} alt="" className="w-full h-full object-contain" />}
                </div>
            )}
            {buttonSlot && createPortal(
                <button type="button" className="call-tools-row" onClick={() => { setOpen(true); onOpen?.(); }}><span>立绘</span><span>设置</span></button>,
                buttonSlot,
            )}
            {open && (
                <div className="absolute inset-x-3 top-1/4 z-[121] flex flex-col gap-2 rounded-2xl bg-black/85 p-3 text-sm text-white">
                    <div className="flex gap-2 overflow-x-auto">
                        <button type="button" onClick={() => save({ ...data, active: "" })} className="shrink-0 px-2">默认头像</button>
                        {data.items.map((item, i) => (
                            <button key={item.id} type="button" onClick={() => save({ ...data, active: item.id })}
                                className={`shrink-0 rounded-lg border px-3 py-2 ${item.id === data.active ? "border-white" : "border-white/30"}`}>
                                {item.video ? "视频" : "图片"} {i + 1}
                            </button>
                        ))}
                    </div>
                    <label>上传立绘
                        <input type="file" accept="image/*" onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            const id = String(Date.now());
                            save({ ...ref.current, items: [...ref.current.items, { id, blob: file }], active: id });
                        }} />
                    </label>
                    {selected && (
                        <label>这张对应的情绪{" "}
                            <select value={selected.mood || ""} className="rounded bg-white/10 p-1"
                                onChange={(e) => save({ ...data, items: data.items.map(i => i.id === selected.id ? { ...i, mood: e.target.value } : i) })}>
                                {["", ...Object.keys(MOODS)].map(m => <option key={m} value={m} className="text-black">{m || "无"}</option>)}
                            </select>
                        </label>
                    )}
                    <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={2} className="rounded bg-white/10 p-2" />
                    <button type="button" disabled={!!data.pending} onClick={generate} className="rounded-lg bg-blue-600 py-2 disabled:opacity-50">用当前立绘生成 5 秒视频（按次扣费）</button>
                    {selected && <button type="button" onClick={() => save({ ...data, items: data.items.filter(i => i !== selected), active: "" })}>删除当前项</button>}
                    {message && <span>{message}</span>}
                    <button type="button" onClick={() => setOpen(false)}>关闭</button>
                </div>
            )}
        </>
    );
}
