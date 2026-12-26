"use client";

import { useEffect, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { hydrateKvDb, kvSet } from "@/lib/kv-db";
import { BUBBLE_STORE, bubbleRule, loadBubbles, loadPresets, parseNinePatch, savePresets, type Box, type BubblePreset, type Bubble, type Bubbles, type Side } from "@/lib/nine-patch";

const CSS = `
.bt{position:absolute;inset:0;z-index:50;display:flex;flex-direction:column;background:var(--c-bg,#fff);color:var(--c-text,#222);padding-top:var(--page-header-safe-top,48px)}
.bt button,.bt .bt-file{font:inherit;font-size:14px;min-height:40px;padding:0 16px;border-radius:999px;background:#8882;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
.bt [aria-pressed=true],.bt .bt-file{background:#38acfc;color:#fff}
.bt-row{display:flex;gap:8px;align-items:center}
.bt-stage{padding:16px;display:flex;flex-direction:column;gap:12px;background:#8881;max-height:40%;overflow:auto;flex-shrink:0}
.bt-msg{max-width:78%;align-self:flex-start;white-space:pre-wrap;word-break:break-word;background:#8883;padding:10px 14px;border-radius:10px}
.bt-msg.user{align-self:flex-end}
.bt-body{flex:1;overflow-y:auto;padding:12px 16px calc(env(safe-area-inset-bottom) + 16px);display:flex;flex-direction:column;gap:10px;font-size:13px}
.bt-body input[type=range]{flex:1;min-width:0}
`;
const EDGES = ["上", "右", "下", "左"];

export function BeautifyApp({ onClose }: { onClose: () => void }) {
    const [all, setAll] = useState<Bubbles>({});
    const [side, setSide] = useState<Side>("assistant");
    const [text, setText] = useState("今天想聊点什么？");
    const [tip, setTip] = useState("");

    const [presets, setPresets] = useState<BubblePreset[]>([]);
    const [name, setName] = useState("");
    const [confirmDel, setConfirmDel] = useState("");

    useEffect(() => { void hydrateKvDb().then(() => { setAll(loadBubbles()); setPresets(loadPresets()); }); }, []);

    function keep(next: BubblePreset[]) { setPresets(next); savePresets(next); setConfirmDel(""); }
    // 同名预设直接覆盖，避免重复导入堆出一串一样的
    function addPreset(title: string, bubble: Bubble) {
        const old = presets.find(p => p.name === title);
        keep(old ? presets.map(p => p === old ? { ...old, bubble } : p) : [...presets, { id: crypto.randomUUID(), name: title, bubble }]);
    }

    const b = all[side];
    function save(next: Bubbles) { setAll(next); kvSet(BUBBLE_STORE, JSON.stringify(next)); }
    const patch = (p: Partial<Bubble>) => save({ ...all, [side]: { ...b!, ...p } });

    async function load(file?: File) {
        if (!file) return;
        try {
            const { bubble, marked } = await parseNinePatch(file, side);
            save({ ...all, [side]: bubble });
            addPreset(file.name.replace(/(\.9)?\.(png|webp)$/i, ""), bubble);
            setTip(marked ? "已识别点九黑线并存入预设，聊天里立即生效" : "没找到黑线，已存入预设。用滑块调好后，点“存为预设”覆盖保存");
        } catch (e) {
            setTip(e instanceof Error ? e.message : "读取图片失败");
        }
    }

    const slider = (label: string, value: number, min: number, max: number, on: (n: number) => void, step = 1) => (
        <label key={label} className="bt-row"><span style={{ width: 64 }}>{label}</span><input type="range" min={min} max={max} step={step} value={value} onChange={e => on(Number(e.target.value))} /><span style={{ width: 32, textAlign: "right" }}>{value}</span></label>
    );
    // 对边之和必须小于图片尺寸，否则中间没有可拉伸的部分
    const setSlice = (i: number, n: number) => {
        const next = [...b!.slice] as Box;
        next[i] = Math.min(n, (i % 2 ? b!.w : b!.h) - 1 - b!.slice[(i + 2) % 4]);
        patch({ slice: next });
    };

    return (
        <div className="bt">
            <style>{CSS + (["assistant", "user"] as const).map(s => all[s] ? bubbleRule(`.bt .bt-msg.${s}`, all[s]!) : "").join("")}</style>
            <div className="bt-row" style={{ padding: "4px 8px 8px", justifyContent: "space-between" }}>
                <button type="button" aria-label="返回" onClick={onClose}><ChevronLeft size={22} /></button>
                <b>美化室</b>
                <span style={{ width: 54 }} />
            </div>
            <div className="bt-stage">
                <div className="bt-msg assistant">{text}</div>
                <div className="bt-msg user">好</div>
                <div className="bt-msg user">{"这是一条比较长的消息，用来检查气泡拉伸后\n边角和文字位置是否正常。"}</div>
            </div>
            <div className="bt-body">
                <div className="bt-row">
                    {([["assistant", "对方气泡"], ["user", "我的气泡"]] as const).map(([id, name]) => <button type="button" key={id} style={{ flex: 1 }} aria-pressed={side === id} onClick={() => { setSide(id); setTip(""); }}>{name}</button>)}
                </div>
                <div className="bt-row">
                    <label className="bt-file" style={{ flex: 1 }}>导入点九图<input type="file" accept="image/png,image/webp" hidden onChange={e => { void load(e.target.files?.[0]); e.target.value = ""; }} /></label>
                    {b && <button type="button" onClick={() => { const next = { ...all }; delete next[side]; save(next); setTip("已恢复默认气泡"); }}>恢复默认</button>}
                </div>
                {tip && <div role="status">{tip}</div>}
                {b && <div className="bt-row">
                    <input aria-label="预设名称" placeholder="预设名称（同名覆盖）" value={name} onChange={e => setName(e.target.value)} style={{ flex: 1, minWidth: 0, padding: 10, borderRadius: 12, background: "#8881", color: "inherit" }} />
                    <button type="button" disabled={!name.trim()} onClick={() => { addPreset(name.trim(), b); setTip(`已保存预设“${name.trim()}”`); }}>存为预设</button>
                </div>}
                {presets.length > 0 && <>
                    <b>我的预设（点一下套用到{side === "user" ? "我的" : "对方"}气泡）</b>
                    {presets.map(p => <div key={p.id} className="bt-row">
                        <button type="button" style={{ flex: 1, minWidth: 0, justifyContent: "flex-start", gap: 10 }} onClick={() => { save({ ...all, [side]: p.bubble }); setName(p.name); setTip(`已套用“${p.name}”`); }}>
                            <img src={p.bubble.src} alt="" style={{ width: 32, height: 32, objectFit: "contain" }} />{p.name}
                        </button>
                        <button type="button" onClick={() => { if (confirmDel !== p.id) return setConfirmDel(p.id); keep(presets.filter(x => x.id !== p.id)); }}>{confirmDel === p.id ? "确认删除" : "删除"}</button>
                    </div>)}
                </>}
                <input aria-label="预览文字" value={text} onChange={e => setText(e.target.value)} style={{ padding: 10, borderRadius: 12, background: "#8881", color: "inherit" }} />
                {b ? <>
                    <b>整体</b>
                    {slider("缩小倍数", b.scale, 1, 4, scale => patch({ scale }), 0.25)}
                    {slider("字号", b.font, 10, 22, font => patch({ font }), 0.5)}
                    <label className="bt-row"><span style={{ width: 64 }}>文字颜色</span><input type="color" value={b.color} onChange={e => patch({ color: e.target.value })} /></label>
                    <b>文字边距</b>
                    {EDGES.map((n, i) => slider(`${n}边距`, b.pad[i], 0, 60, v => { const pad = [...b.pad] as Box; pad[i] = v; patch({ pad }); }))}
                    <b>拉伸边界（边角保持不变的范围）</b>
                    {EDGES.map((n, i) => slider(`${n}固定`, b.slice[i], 0, (i % 2 ? b.w : b.h) - 1, v => setSlice(i, v)))}
                </> : <p style={{ opacity: 0.6 }}>导入一张 .9.png 或点一个预设，就能在这里调整并预览。</p>}
            </div>
        </div>
    );
}
