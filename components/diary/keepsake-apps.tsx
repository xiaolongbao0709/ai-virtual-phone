"use client";

import { useState } from "react";
import { ChevronLeft } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import { FRAMES, POSES, STICKERS, W, canvas, takePhoto } from "@/lib/photo-booth";
import { remember } from "@/lib/keepsake-items";
import { buildReport } from "@/lib/keepsakes";

async function share(url: string, name: string) {
  const file = new File([await (await fetch(url)).blob()], name, { type: "image/jpeg" });
  if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {});
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
}

export function KeepsakeApp({ mode, onBack }: { mode: "booth" | "report"; onBack: () => void }) {
  const characters = loadCharacters();
  const [id, setId] = useState(characters[0]?.id ?? "");
  const [frame, setFrame] = useState<keyof typeof FRAMES>("奶油白");
  const [pose, setPose] = useState(POSES[0]);
  const [stickers, setStickers] = useState<string[]>(["💗"]);
  const [me, setMe] = useState("");
  const [image, setImage] = useState("");
  const [memory, setMemory] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const character = characters.find(c => c.id === id);
  const year = new Date().getFullYear();

  async function shoot() {
    if (!character) return;
    setImage(await takePhoto(id, pose, frame, stickers, me));
    setStatus("已存进相册");
  }

  async function report() {
    if (!character) return;
    const r = buildReport(id, year);
    if (!r.total) throw new Error("今年还没有和这个角色的聊天记录");
    const lines: [string, number][] = [
      [`我和${character.name}的 ${year}`, 56],
      [`聊天 ${r.days} 天，共 ${r.total} 条消息`, 36],
      ["常说的词", 44], ...r.words.map(([w, n]): [string, number] => [`${w} × ${n}`, 32]),
      ["一起听过的歌", 44], ...(r.songs.length ? r.songs.map(([s, n]): [string, number] => [`${s}（${n} 次）`, 32]) : [["还没有记录", 32] as [string, number]]),
      ["重要时刻", 44], ...r.moments.map((m): [string, number] => [m, 30]),
    ];
    const { c, g } = canvas(120 + lines.reduce((s, [, size]) => s + size * 2, 0), "#fff8f3");
    g.textAlign = "center"; g.textBaseline = "middle";
    let y = 60;
    for (const [text, size] of lines) {
      g.fillStyle = size >= 44 ? "#c2566b" : "#444";
      g.font = `${size}px sans-serif`;
      g.fillText(text, W / 2, y + size, W - 80);
      y += size * 2;
    }
    setImage(c.toDataURL("image/jpeg", 0.9));
    setMemory(lines.map(([t]) => t).join("；"));
  }

  async function run() {
    setBusy(true); setStatus("生成中…");
    try { setStatus(""); await (mode === "booth" ? shoot() : report()); }
    catch (e) { setStatus(e instanceof Error ? e.message : "生成失败"); }
    finally { setBusy(false); }
  }

  return (
    <section className="diary-app">
      <header className="diary-app-header">
        <button type="button" className="diary-icon-btn" onClick={onBack} aria-label="返回"><ChevronLeft size={20} /></button>
        <div><h1>{mode === "booth" ? "合照机" : "关系年报"}</h1></div>
        <span className="diary-header-spacer" />
      </header>
      <main className="diary-page">
        <select value={id} disabled={busy} onChange={e => { setId(e.target.value); setImage(""); }}>
          {characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {mode === "booth" && <>
          <label>相框 <select value={frame} onChange={e => setFrame(e.target.value as keyof typeof FRAMES)}>{Object.keys(FRAMES).map(f => <option key={f}>{f}</option>)}</select></label>
          <label>姿势 <select value={pose} onChange={e => setPose(e.target.value)}>{POSES.map(p => <option key={p}>{p}</option>)}</select></label>
          <div>贴纸 {STICKERS.map(s => (
            <button key={s} type="button" aria-pressed={stickers.includes(s)} style={{ padding: 8, opacity: stickers.includes(s) ? 1 : 0.3 }}
              onClick={() => setStickers(v => v.includes(s) ? v.filter(x => x !== s) : [...v, s])}>{s}</button>
          ))}</div>
          <input placeholder="我的外貌（如：短发、戴眼镜）" value={me} onChange={e => setMe(e.target.value)} />
        </>}
        <button type="button" disabled={busy || !character} onClick={run}>{mode === "booth" ? "拍一张" : "生成年报"}</button>
        {status && <p role="status">{status}</p>}
        {image && <>
          <img src={image} alt="生成结果" style={{ width: "100%" }} />
          <button type="button" onClick={() => share(image, `${mode}-${year}.jpg`)}>分享 / 保存</button>
          <button type="button" onClick={async () => {
            await remember(id, mode === "report" ? `report_${year}` : `booth_${Date.now()}`, mode === "report" ? memory : `${new Date().toLocaleDateString("zh-CN")} 我和对方拍了一张“${pose}”合照`);
            setStatus("已记入记忆");
          }}>记入记忆</button>
        </>}
      </main>
    </section>
  );
}
