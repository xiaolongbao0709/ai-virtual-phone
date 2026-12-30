"use client";
import { useEffect, useState } from "react";
import { Chips, Desk, Who, useCharacter } from "./desk";
import { loadCharacters } from "@/lib/character-storage";
import { kvGet, kvSet } from "@/lib/kv-db";
import { loadImageGenerationSettings, saveImageGenerationSettings } from "@/lib/settings-storage";
import { getChatImageFromIndexedDB, saveChatImageToIndexedDB } from "@/lib/chat-asset-storage";
import { loadAlbum, removeAlbumItem, type AlbumItem } from "@/lib/character-album";
import { FRAMES, POSES, SCENES, STICKERS, STYLES, takePhoto } from "@/lib/photo-booth";
import { remember } from "@/lib/keepsake-items";

const keys = <T extends object>(o: T) => Object.keys(o) as (keyof T & string)[];

async function share(url: string) {
  const file = new File([await (await fetch(url)).blob()], "合照.jpg", { type: "image/jpeg" });
  if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {});
  const a = document.createElement("a");
  a.href = url; a.download = file.name; a.click();
}

export function PhotoBoothApp({ onBack }: { onBack: () => void }) {
  const [id, setId] = useCharacter();
  const [settings, setSettings] = useState(loadImageGenerationSettings);
  const [reference, setReference] = useState("");
  const [scene, setScene] = useState<keyof typeof SCENES>("照相馆");
  const [style, setStyle] = useState<keyof typeof STYLES>("大头贴");
  const [pose, setPose] = useState(POSES[0]);
  const [frame, setFrame] = useState<keyof typeof FRAMES>("奶白");
  const [stickers, setStickers] = useState<string[]>(["💗"]);
  const [me, setMe] = useState(() => kvGet("booth-my-look") || "");
  const [extra, setExtra] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [photos, setPhotos] = useState<AlbumItem[]>([]);
  const [viewing, setViewing] = useState<AlbumItem | null>(null);
  const character = loadCharacters().find(c => c.id === id);

  const nai = settings.provider === "novelai";
  const presets = (nai ? settings.novelai?.presets : settings.openaiPresets) ?? [];
  const activeId = (nai ? settings.novelai?.activePresetId : settings.activeOpenAiPresetId) || presets[0]?.id;
  const active = settings.openaiPresets?.find(p => p.id === activeId) ?? settings.openaiPresets?.[0];
  const openai = active ? { ...settings, ...active } : settings;
  const ready = settings.enabled && Boolean(nai ? settings.novelai?.apiKey?.trim() : openai.apiKey?.trim() && openai.baseUrl?.trim() && openai.model?.trim());
  const assetId = settings.characterReferences?.[id]?.assetId;

  const reload = async () => {
    const all = await loadAlbum();
    const mine = all.filter(i => i.characterId === id && i.type === "image" && i.name.startsWith("合照")).reverse();
    setPhotos(mine);
    return mine;
  };
  useEffect(() => { setViewing(null); setStatus(""); void reload().catch(() => setStatus("照片墙读取失败")); }, [id]);
  useEffect(() => {
    let live = true;
    setReference("");
    if (assetId) void getChatImageFromIndexedDB(assetId).then(url => { if (live) setReference(url ?? ""); });
    return () => { live = false; };
  }, [assetId]);

  // 只改合照机关心的两项，其余沿用设置页最新的内容
  const choosePreset = (presetId: string) => {
    const latest = loadImageGenerationSettings();
    const next = nai && latest.novelai ? { ...latest, novelai: { ...latest.novelai, activePresetId: presetId } } : { ...latest, activeOpenAiPresetId: presetId };
    saveImageGenerationSettings(next); setSettings(next);
  };
  const upload = async (file?: File) => {
    if (!file || !id) return;
    try {
      const asset = await saveChatImageToIndexedDB(file);
      const latest = loadImageGenerationSettings();
      const next = { ...latest, characterReferences: { ...latest.characterReferences, [id]: { assetId: asset, updatedAt: Date.now() } } };
      saveImageGenerationSettings(next); setSettings(next);
    } catch { setStatus("参考图保存失败"); }
  };

  const shoot = async () => {
    setBusy(true); setStatus(""); setViewing(null);
    try {
      await takePhoto(id, pose, frame, stickers, me, { scene, style, extra, settings: loadImageGenerationSettings() });
      setViewing((await reload())[0] ?? null);
    } catch (e) { setStatus(e instanceof Error ? e.message : "生成失败"); }
    finally { setBusy(false); }
  };

  const row = <T extends string>(label: string, options: T[], value: T, set: (v: T) => void) =>
    <><span className="env-hint">{label}</span><Chips label={label} options={options} value={[value]} onPick={set} /></>;

  return (
    <Desk title="合照机" hint="和 TA 拍一张大头贴" onBack={onBack}>
      <Who value={id} disabled={busy} onChange={setId} />

      <div className="env-card">
        <p><b>{ready ? "● 生图已就绪" : "○ 生图还没配置好"}</b></p>
        <small>{ready ? `${nai ? "NovelAI" : openai.model}` : "到「设置 → 图像生成」打开开关并填好密钥和模型，再回来拍。"}</small>
        {presets.length > 1 && <div className="env-chips" role="group" aria-label="生图预设">
          {presets.map(p => <button type="button" key={p.id} disabled={busy} aria-pressed={p.id === activeId} onClick={() => choosePreset(p.id)}>{p.name}</button>)}
        </div>}
        {presets.length > 1 && <small>切换预设会同时改变全局生图设置。</small>}
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 10 }}>
          {reference && <img src={reference} alt="角色参考图" style={{ width: 56, height: 56, objectFit: "cover", borderRadius: 4 }} />}
          <label className="env-btn is-quiet" style={{ display: "inline-flex", alignItems: "center" }}>
            {assetId ? "换参考图" : "上传 TA 的参考图"}
            <input type="file" accept="image/*" hidden onChange={e => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
          <small>{nai ? "NovelAI 不使用参考图" : "让 TA 每次长得一样"}</small>
        </div>
      </div>

      <div className="env-desk">
        {row("场景", keys(SCENES), scene, setScene)}
        {row("画风", keys(STYLES), style, setStyle)}
        {row("姿势", POSES, pose, setPose)}
        {row("相纸", keys(FRAMES), frame, setFrame)}
        <span className="env-hint">贴纸</span>
        <Chips label="贴纸" options={STICKERS} value={stickers} onPick={s => setStickers(v => v.includes(s) ? v.filter(x => x !== s) : [...v, s])} />
        <input aria-label="我的外貌" placeholder={nai ? "我的外貌（英文标签）" : "我的外貌（如：短发、戴眼镜）"} value={me} onChange={e => { setMe(e.target.value); kvSet("booth-my-look", e.target.value); }} />
        <input aria-label="补充要求" placeholder={nai ? "补充标签（可不填）" : "补充要求（如：穿校服、撑一把伞）"} value={extra} onChange={e => setExtra(e.target.value)} />
      </div>
      <button type="button" className="env-btn" disabled={busy || !character || !ready} onClick={() => { void shoot(); }}>{busy ? "冲洗中，请稍等…" : "咔嚓，拍一张"}</button>
      {status && <p role="alert">{status}</p>}

      {viewing && <div className="env-card">
        <img src={viewing.url} alt={viewing.name} style={{ width: "100%" }} />
        <div className="env-chips">
          <button type="button" onClick={() => { void share(viewing.url); }}>分享 / 保存</button>
          <button type="button" onClick={async () => { await remember(id, `booth_${viewing.id}`, `我和对方拍过一张${viewing.name}`); setStatus("已记入记忆"); }}>记入记忆</button>
          <button type="button" onClick={async () => { if (!window.confirm("从照片墙和相册里删掉这张？")) return; await removeAlbumItem(viewing.id); setViewing(null); await reload(); }}>删除</button>
          <button type="button" onClick={() => setViewing(null)}>收起</button>
        </div>
      </div>}

      {photos.length > 0 && <>
        <span className="env-hint">照片墙 · {photos.length} 张</span>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
          {photos.map((p, i) => (
            <button type="button" key={p.id} aria-label={p.name} onClick={() => setViewing(p)}
              style={{ padding: 0, border: 0, background: "none", transform: `rotate(${[-3, 2, -1][i % 3]}deg)`, boxShadow: "0 3px 8px rgba(0,0,0,.2)" }}>
              <img src={p.url} alt="" loading="lazy" style={{ display: "block", width: "100%", aspectRatio: "3/4", objectFit: "cover" }} />
            </button>
          ))}
        </div>
      </>}
    </Desk>
  );
}
