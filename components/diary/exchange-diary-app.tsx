"use client";
import { useEffect, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import { loadPages, paragraphs, replyDue, replyTo, writePage } from "@/lib/exchange-diary";

export function ExchangeDiaryApp({ onBack }: { onBack: () => void }) {
  const chars = loadCharacters();
  const [charId, setCharId] = useState(chars[0]?.id ?? "");
  const [draft, setDraft] = useState("");
  const [, setTick] = useState(0);
  const refresh = () => setTick(t => t + 1);
  useEffect(() => {
    replyDue();
    const timer = window.setInterval(refresh, 3000);
    return () => window.clearInterval(timer);
  }, []);
  const pages = loadPages().filter(p => p.characterId === charId);
  const waiting = pages.find(p => p.author === "user" && !p.replied);
  const name = chars.find(c => c.id === charId)?.name ?? "TA";

  return (
    <section className="diary-app">
      <header className="diary-app-header">
        <button type="button" className="diary-icon-btn" onClick={onBack} aria-label="返回"><ChevronLeft size={20} /></button>
        <div><h1>交换日记</h1><p>一人一篇，轮流写</p></div>
      </header>
      <main style={{ overflowY: "auto", padding: 16, display: "grid", gap: 12, alignContent: "start" }}>
        <select value={charId} onChange={e => setCharId(e.target.value)}>
          {chars.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {pages.map(p => (
          <article key={p.id} style={{ border: "1px solid currentColor", borderRadius: 12, padding: 12 }}>
            <strong>{p.author === "user" ? "我" : name} · {new Date(p.createdAt).toLocaleString("zh-CN")}</strong>
            {paragraphs(p.text).map((text, i) => (
              <div key={i} style={{ margin: "8px 0" }}>
                <p>{text}</p>
                {p.notes?.[i] && <p style={{ marginLeft: 16, color: "#c0392b", fontSize: 13 }}>✎ {name}：{p.notes[i]}</p>}
              </div>
            ))}
          </article>
        ))}
        {waiting ? (<>
          <p>{waiting.error ?? `本子在${name}那里，晚点再来看。`}</p>
          <button type="button" onClick={() => { void replyTo(waiting.id); }}>{waiting.error ? "重试" : "催一下"}</button>
        </>) : (<>
          <textarea rows={8} value={draft} onChange={e => setDraft(e.target.value)} placeholder="今天想写点什么…换行分段" />
          <button type="button" disabled={!charId || !draft.trim()} onClick={() => { writePage(charId, draft.trim()); setDraft(""); refresh(); }}>写好了，交给TA</button>
        </>)}
      </main>
    </section>
  );
}
