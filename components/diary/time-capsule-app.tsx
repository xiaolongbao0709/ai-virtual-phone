"use client";
import { useState } from "react";
import { ChevronLeft } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import { createCapsule, loadCapsules, openCapsule, removeCapsule } from "@/lib/time-capsule";

export function TimeCapsuleApp({ onBack, onNotice }: { onBack: () => void; onNotice?: (m: string) => void }) {
  const chars = loadCharacters();
  const [charId, setCharId] = useState(chars[0]?.id ?? "");
  const [letter, setLetter] = useState("");
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);
  const openAt = date ? new Date(`${date}T00:00:00`).getTime() : 0;

  const run = async (job: () => Promise<void>, done?: () => void) => {
    setBusy(true);
    try { await job(); done?.(); }
    catch (e) { onNotice?.(e instanceof Error ? e.message : "操作失败"); }
    finally { setBusy(false); setTick(t => t + 1); }
  };
  const para = { whiteSpace: "pre-wrap" as const, margin: "8px 0" };

  return (
    <section className="diary-app">
      <header className="diary-app-header">
        <button type="button" className="diary-icon-btn" onClick={onBack} aria-label="返回"><ChevronLeft size={20} /></button>
        <div><h1>时间胶囊</h1><p>各写一封信，到期再拆</p></div>
      </header>
      <main style={{ overflowY: "auto", padding: 16, display: "grid", gap: 12, alignContent: "start" }}>
        <select value={charId} onChange={e => setCharId(e.target.value)}>
          {chars.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <textarea rows={6} value={letter} onChange={e => setLetter(e.target.value)} placeholder="写给以后的话…" />
        <input type="date" value={date} onChange={e => setDate(e.target.value)} />
        <button type="button" disabled={busy || !charId || !letter.trim() || openAt <= Date.now()}
          onClick={() => run(() => createCapsule(charId, letter.trim(), openAt), () => setLetter(""))}>
          {busy ? "请稍候…" : "封存"}
        </button>
        {loadCapsules().sort((a, b) => a.openAt - b.openAt).map(c => (
          <article key={c.id} style={{ border: "1px solid currentColor", borderRadius: 12, padding: 12 }}>
            <strong>{chars.find(x => x.id === c.characterId)?.name ?? "已删除的角色"} · {new Date(c.openAt).toLocaleDateString("zh-CN")}</strong>
            {c.reply ? (<>
              <p style={para}>我：{c.userLetter}</p>
              <p style={para}>TA：{c.charLetter}</p>
              <p style={para}>回应：{c.reply}</p>
            </>) : c.openAt <= Date.now()
              ? <p><button type="button" disabled={busy} onClick={() => run(() => openCapsule(c.id))}>拆开</button></p>
              : <p>未到期，内容封存中</p>}
            <button type="button" disabled={busy} onClick={() => { if (window.confirm("删除后无法恢复，确定？")) { removeCapsule(c.id); setTick(t => t + 1); } }}>删除</button>
          </article>
        ))}
      </main>
    </section>
  );
}
