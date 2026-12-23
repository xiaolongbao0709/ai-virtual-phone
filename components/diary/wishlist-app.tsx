"use client";
import { useEffect, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import { completeWish, loadWishes, scanWishes, updateWish } from "@/lib/wishlist";

export function WishlistApp({ onBack, onNotice }: { onBack: () => void; onNotice?: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);
  const refresh = () => setTick(t => t + 1);
  useEffect(() => { scanWishes(); refresh(); }, []);
  const chars = loadCharacters();

  const complete = async (id: string) => {
    setBusy(true);
    try { await completeWish(id); }
    catch (e) { onNotice?.(e instanceof Error ? e.message : "生成失败"); }
    finally { setBusy(false); refresh(); }
  };
  const list = loadWishes().filter(w => !w.removed).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <section className="diary-app">
      <header className="diary-app-header">
        <button type="button" className="diary-icon-btn" onClick={onBack} aria-label="返回"><ChevronLeft size={20} /></button>
        <div><h1>愿望清单</h1><p>聊天里说过的“下次”</p></div>
      </header>
      <main style={{ overflowY: "auto", padding: 16, display: "grid", gap: 12, alignContent: "start" }}>
        {list.length === 0 && <p>还没有约定。聊天时说一句“下次想去海边”试试。</p>}
        {list.map(w => (
          <article key={w.id} style={{ border: "1px solid currentColor", borderRadius: 12, padding: 12 }}>
            <strong>{w.text}</strong>
            <p>{chars.find(c => c.id === w.characterId)?.name ?? "角色"} · {new Date(w.createdAt).toLocaleDateString("zh-CN")}</p>
            {w.doneAt && <span style={{ display: "inline-block", transform: "rotate(-8deg)", border: "2px solid #c0392b", color: "#c0392b", borderRadius: 6, padding: "2px 8px" }}>已完成</span>}
            {w.scene
              ? <p style={{ whiteSpace: "pre-wrap" }}>{w.scene}</p>
              : <p><button type="button" disabled={busy} onClick={() => complete(w.id)}>{w.doneAt ? "重新生成剧情" : "完成，盖章"}</button></p>}
            <button type="button" disabled={busy} onClick={() => { updateWish(w.id, { removed: true }); refresh(); }}>移除</button>
          </article>
        ))}
      </main>
    </section>
  );
}
