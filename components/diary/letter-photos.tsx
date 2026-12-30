"use client";
import { useEffect, useState } from "react";
import { getChatImageFromIndexedDB, saveChatImageToIndexedDB } from "@/lib/chat-asset-storage";
import { compressImage } from "@/lib/chat-image-utils";

const MAX = 4;

function Photo({ id }: { id: string }) {
  const [url, setUrl] = useState<string | null>();
  useEffect(() => { void getChatImageFromIndexedDB(id).then(setUrl).catch(() => setUrl(null)); }, [id]);
  if (url === null) return <small>照片丢失了</small>;
  return url ? <img src={url} alt="信里的照片" style={{ display: "block", width: "100%" }} /> : null;
}

/** 夹在信里的照片；传了 onChange 就能添加和取下 */
export function LetterPhotos({ ids, onChange }: { ids: string[]; onChange?: (ids: string[]) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const add = async (files: File[]) => {
    setBusy(true); setError("");
    try {
      const added: string[] = [];
      for (const file of files.slice(0, MAX - ids.length)) {
        const blob = await (await fetch(await compressImage(file, 1280))).blob();
        added.push(await saveChatImageToIndexedDB(blob));
      }
      onChange?.([...ids, ...added]);
    } catch { setError("照片没存上，换一张试试"); }
    finally { setBusy(false); }
  };

  return (
    <>
      {ids.length > 0 && <div style={{ display: "flex", flexWrap: "wrap", gap: 12, justifyContent: "center" }}>
        {ids.map((id, i) => (
          <figure key={id} style={{ width: ids.length > 1 ? "44%" : "70%", margin: 0, padding: "6px 6px 18px", background: "#fff", boxShadow: "0 3px 8px rgba(0,0,0,.2)", transform: `rotate(${i % 2 ? 2 : -2}deg)` }}>
            <Photo id={id} />
            {onChange && <button type="button" style={{ border: 0, background: "none", color: "#9e2b2f", fontSize: 12 }} onClick={() => onChange(ids.filter(x => x !== id))}>取下</button>}
          </figure>
        ))}
      </div>}
      {onChange && ids.length < MAX && <label className="env-btn is-quiet" style={{ display: "grid", placeItems: "center" }}>
        {busy ? "正在夹进去…" : `夹一张照片（${ids.length}/${MAX}）`}
        <input type="file" accept="image/*" multiple hidden disabled={busy} onChange={e => { const files = Array.from(e.target.files ?? []); e.target.value = ""; if (files.length) void add(files); }} />
      </label>}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
