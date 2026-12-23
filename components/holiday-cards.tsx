"use client";

import { useEffect, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { ItemActions } from "./diary/item-actions";
import { loadCharacters } from "@/lib/character-storage";
import { isKvHydrated, kvGet, kvSet } from "@/lib/kv-db";
import { CHANGELOG } from "@/lib/changelog";
import { Anniversary, Card, armCardPushes, deliverCards, loadAnniversaries, loadCards, openCard, saveAnniversaries } from "@/lib/holiday-cards";

const overlay: React.CSSProperties = { position: "fixed", inset: 0, zIndex: 10000, display: "grid", placeItems: "center", padding: 24, background: "rgba(40,30,35,.55)" };
const paper: React.CSSProperties = { width: "min(100%, 340px)", maxHeight: "80vh", overflowY: "auto", padding: 24, borderRadius: 18, background: "#fffaf4", color: "#5a464b", boxShadow: "0 18px 50px rgba(0,0,0,.25)", textAlign: "center" };
const button: React.CSSProperties = { marginTop: 16, padding: "8px 24px", borderRadius: 99, background: "#c2566b", color: "#fff" };

function Letter({ card, onClose }: { card: Card; onClose: () => void }) {
  const [open, setOpen] = useState(Boolean(card.opened));
  const name = loadCharacters().find(c => c.id === card.characterId)?.name ?? "TA";
  return (
    <div style={overlay} role="dialog" aria-modal="true">
      {!open ? (
        <button type="button" style={{ ...paper, background: "linear-gradient(160deg,#ffe3e8,#fff1dc)" }} onClick={() => { openCard(card.id); setOpen(true); }}>
          <div style={{ fontSize: 72 }}>💌</div>
          <p>{name} 寄来一封信</p>
          <small>轻点拆开</small>
        </button>
      ) : (
        <div style={{ ...paper, fontFamily: "Georgia, 'Songti SC', serif" }}>
          <div style={{ padding: 28, borderRadius: 12, fontSize: 64, background: card.badge ? "linear-gradient(160deg,#f7e3a8,#fff6dc,#f6cfd6)" : "linear-gradient(160deg,#ffd9e1,#ffeecf,#dcebff)" }}>{card.icon}{card.badge && <div style={{ fontSize: 30 }}>{card.badge}</div>}</div>
          <h2 style={{ margin: "16px 0 4px", fontSize: 22, letterSpacing: 2 }}>{card.title}</h2>
          <small>{card.date}</small>
          <p style={{ margin: "16px 0", textAlign: "left", lineHeight: 1.9, whiteSpace: "pre-wrap" }}>{card.text}</p>
          <p style={{ textAlign: "right" }}>— {name}</p>
          <button type="button" style={button} onClick={onClose}>收好</button>
        </div>
      )}
    </div>
  );
}

/** 全局：更新公告 + 未拆的信 */
export function HolidayCardHost() {
  const [card, setCard] = useState<Card>();
  const [news, setNews] = useState(false);
  useEffect(() => {
    const check = async () => {
      if (!isKvHydrated()) return;
      setNews(kvGet("changelog-seen") !== CHANGELOG[0].version);
      await deliverCards();
      setCard(current => current ?? loadCards().find(c => !c.opened));
    };
    const first = window.setTimeout(check, 3000);
    const timer = window.setInterval(check, 60_000);
    // 启动后和切到后台时刷新离线推送预约
    const arm = () => { void armCardPushes(); };
    const onHide = () => { if (document.hidden) arm(); };
    const armLater = window.setTimeout(arm, 30_000);
    document.addEventListener("visibilitychange", onHide);
    return () => { clearTimeout(first); clearTimeout(armLater); clearInterval(timer); document.removeEventListener("visibilitychange", onHide); };
  }, []);

  if (news) return (
    <div style={overlay} role="dialog" aria-modal="true">
      <div style={{ ...paper, textAlign: "left" }}>
        <h2 style={{ fontSize: 20 }}>更新公告</h2>
        {CHANGELOG.slice(0, 2).map(entry => (
          <div key={entry.version} style={{ marginTop: 12 }}>
            <strong>{entry.title}</strong> <small>{entry.version}</small>
            <ul style={{ paddingLeft: 18, listStyle: "disc" }}>{entry.items.map(i => <li key={i}>{i}</li>)}</ul>
          </div>
        ))}
        <button type="button" style={button} onClick={() => { kvSet("changelog-seen", CHANGELOG[0].version); setNews(false); }}>知道了</button>
      </div>
    </div>
  );
  return card ? <Letter key={card.id} card={card} onClose={() => setCard(undefined)} /> : null;
}

export function HolidayCardApp({ onBack }: { onBack: () => void }) {
  const characters = loadCharacters();
  const [id, setId] = useState(characters[0]?.id ?? "");
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [list, setList] = useState(loadAnniversaries);
  const [repeat, setRepeat] = useState<NonNullable<Anniversary["repeat"]>>("year");
  const [push, setPush] = useState("");
  const [viewing, setViewing] = useState<Card>();
  const update = (next: typeof list) => { saveAnniversaries(next); setList(next); };
  const who = (cid: string) => characters.find(c => c.id === cid)?.name ?? "TA";

  return (
    <section className="diary-app">
      <header className="diary-app-header">
        <button type="button" className="diary-icon-btn" onClick={onBack} aria-label="返回"><ChevronLeft size={20} /></button>
        <div><h1>节日卡片</h1></div>
        <span className="diary-header-spacer" />
      </header>
      <main className="diary-home" style={{ overflowY: "auto" }}>
        <strong>我的纪念日</strong>
        <select value={id} onChange={e => setId(e.target.value)}>{characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <input placeholder="名称，如：我的生日" value={name} onChange={e => setName(e.target.value)} />
        <input type="date" aria-label="日期" value={date} onChange={e => setDate(e.target.value)} />
        <select aria-label="重复方式" value={repeat} onChange={e => setRepeat(e.target.value as typeof repeat)}>
          <option value="year">每年（周年）</option><option value="month">每月</option><option value="days">每 100 天和第 520 天</option><option value="once">只这一次</option>
        </select>
        <button type="button" disabled={!id || !name.trim() || !date} onClick={() => { update([...list, { id: crypto.randomUUID(), characterId: id, name: name.trim(), date, repeat }]); setName(""); }}>添加</button>
        {list.map(a => (
          <div key={a.id}>{a.date} {a.name} · {who(a.characterId)}
            <ItemActions kind="anniversary" characterId={a.characterId} id={a.id} onChange={() => setList(loadAnniversaries())} />
          </div>
        ))}
        <button type="button" onClick={async () => { setPush("预约中…"); setPush(await armCardPushes()); }}>检查离线通知</button>
        {push && <p role="status">{push}</p>}
        <strong>收到的卡片</strong>
        {loadCards().filter(c => !c.removed).reverse().map(c => (
          <div key={c.id}>
            <button type="button" style={{ padding: 12 }} onClick={() => setViewing(c)}>{c.icon} {c.title} · {who(c.characterId)} · {c.date}</button>
            <ItemActions kind="card" characterId={c.characterId} id={c.id} onChange={() => setList(loadAnniversaries())} />
          </div>
        ))}
      </main>
      {viewing && <Letter card={viewing} onClose={() => setViewing(undefined)} />}
    </section>
  );
}
