"use client";

import { useState } from "react";
import { Chips, Desk, Who, useCharacter } from "./desk";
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
  const [id, setId] = useCharacter();
  const [frame, setFrame] = useState<keyof typeof FRAMES>("灰烬");
  const [pose, setPose] = useState(POSES[0]);
  const [stickers, setStickers] = useState<string[]>(["💗"]);
  const [me, setMe] = useState("");
  const [image, setImage] = useState("");
  const [memory, setMemory] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const character = characters.find(c => c.id === id);
  const year = new Date().getFullYear();
  const stats = mode === "report" && id ? buildReport(id, year) : null;

  async function shoot() {
    if (!character) return;
    setImage(await takePhoto(id, pose, frame, stickers, me));
    setMemory(`${new Date().toLocaleDateString("zh-CN")} 我和对方拍了一张“${pose}”合照`);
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
    const { c, g } = canvas(120 + lines.reduce((s, [, size]) => s + size * 2, 0), "#e8e5de");
    g.textAlign = "center"; g.textBaseline = "middle";
    let y = 60;
    for (const [text, size] of lines) {
      g.fillStyle = size >= 44 ? "#371e1e" : "#33312f";
      g.font = `${size}px sans-serif`;
      g.fillText(text, W / 2, y + size, W - 80);
      y += size * 2;
    }
    setImage(c.toDataURL("image/jpeg", 0.9));
    setMemory(lines.map(([t]) => t).join("；"));
    setStatus("");
  }

  async function run() {
    setBusy(true); setStatus("生成中…");
    try { await (mode === "booth" ? shoot() : report()); }
    catch (e) { setStatus(e instanceof Error ? e.message : "生成失败"); }
    finally { setBusy(false); }
  }

  return (
    <Desk title={mode === "booth" ? "合照机" : "关系年报"} hint={mode === "booth" ? "和 TA 拍一张大头贴" : "这一年聊过、听过的"} onBack={onBack}>
        <Who value={id} disabled={busy} onChange={v => { setId(v); setImage(""); setStatus(""); }} />
        {stats && <div className="env-card env-stats">
          <span><b>{stats.days}</b>聊天天数</span><span><b>{stats.total}</b>条消息</span><span><b>{stats.songs.length}</b>首歌</span>
        </div>}
        {mode === "booth" && <div className="ks-collage"><b>Together</b></div>}
        {mode === "booth" && <div className="env-desk">
          <span className="env-hint">相框</span>
          <Chips label="相框" options={Object.keys(FRAMES) as (keyof typeof FRAMES)[]} value={[frame]} onPick={setFrame} />
          <span className="env-hint">姿势</span>
          <Chips label="姿势" options={POSES} value={[pose]} onPick={setPose} />
          <span className="env-hint">贴纸</span>
          <Chips label="贴纸" options={STICKERS} value={stickers} onPick={s => setStickers(v => v.includes(s) ? v.filter(x => x !== s) : [...v, s])} />
          <input placeholder="我的外貌（如：短发、戴眼镜）" value={me} onChange={e => setMe(e.target.value)} />
        </div>}
        <button type="button" className="env-btn" disabled={busy || !character} onClick={run}>{mode === "booth" ? "拍一张" : "生成年报"}</button>
        {status && <p role="status">{status}</p>}
        {image && <>
          <img src={image} alt="生成结果" style={{ width: "100%" }} />
          <button type="button" className="env-btn" onClick={() => share(image, `${mode}-${year}.jpg`)}>分享 / 保存</button>
          <button type="button" className="env-btn is-quiet" onClick={async () => {
            await remember(id, mode === "report" ? `report_${year}` : `booth_${Date.now()}`, memory);
            setStatus("已记入记忆");
          }}>记入记忆</button>
        </>}
    </Desk>
  );
}
