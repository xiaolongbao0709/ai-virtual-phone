"use client";

import { useEffect, useState } from "react";
import { ChevronLeft } from "lucide-react";
import { ItemActions } from "./diary/item-actions";
import { Envelope, LetterPaper, waxFor } from "./diary/envelope";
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
    <div className="env-overlay" role="dialog" aria-modal="true" aria-label={card.title}>
      <div className="env-overlay-body">
        {!open ? (
          <Envelope name={name} wax={waxFor(card.characterId)} note="点火漆拆信" animate
            caption={`${name} 寄来一封信`} onOpen={() => { openCard(card.id); setOpen(true); }} />
        ) : (
          <LetterPaper heading={card.badge ? `${card.title}（${card.badge}）` : card.title} date={card.date} stamp={card.icon} sign={name}>{card.text}</LetterPaper>
        )}
        <div className="env-actions">
          <button type="button" className="env-btn is-quiet" onClick={onClose}>{open ? "收好" : "晚点再拆"}</button>
        </div>
      </div>
    </div>
  );
}

/** 这次打开应用期间选了“晚点再拆”的信，不再反复弹出 */
const later = new Set<string>();

/** 全局：更新公告 + 未拆的信 */
export function HolidayCardHost() {
  const [card, setCard] = useState<Card>();
  const [news, setNews] = useState(false);
  useEffect(() => {
    const check = async () => {
      if (!isKvHydrated()) return;
      setNews(kvGet("changelog-seen") !== CHANGELOG[0].version);
      await deliverCards();
      setCard(current => current ?? loadCards().find(c => !c.opened && !c.removed && !later.has(c.id)));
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
  return card ? <Letter key={card.id} card={card} onClose={() => { later.add(card.id); setCard(undefined); }} /> : null;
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
  const cards = loadCards().filter(c => !c.removed).reverse();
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
        <strong>收到的信</strong>
        {!cards.length && <p>还没有信。节日和纪念日当天，TA 会寄过来。</p>}
        <div className="env-list">
          {cards.map(c => (
            <div key={c.id} className="env-item">
              <Envelope name={who(c.characterId)} wax={waxFor(c.characterId)} opened={c.opened}
                note={c.opened ? "再读一遍" : "还没拆"} caption={`${c.icon} ${c.title}，${c.date}`} onOpen={() => setViewing(c)} />
              <ItemActions kind="card" characterId={c.characterId} id={c.id} onChange={() => setList(loadAnniversaries())} />
            </div>
          ))}
        </div>
        <strong>我的纪念日</strong>
        <div className="env-desk">
        <select value={id} onChange={e => setId(e.target.value)}>{characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <input placeholder="名称，如：我的生日" value={name} onChange={e => setName(e.target.value)} />
        <input type="date" aria-label="日期" value={date} onChange={e => setDate(e.target.value)} />
        <select aria-label="重复方式" value={repeat} onChange={e => setRepeat(e.target.value as typeof repeat)}>
          <option value="year">每年（周年）</option><option value="month">每月</option><option value="days">每 100 天和第 520 天</option><option value="once">只这一次</option>
        </select>
        <button type="button" className="env-btn" disabled={!id || !name.trim() || !date} onClick={() => { update([...list, { id: crypto.randomUUID(), characterId: id, name: name.trim(), date, repeat }]); setName(""); }}>添加</button>
        </div>
        {list.map(a => (
          <div key={a.id}>{a.date} {a.name} · {who(a.characterId)}
            <ItemActions kind="anniversary" characterId={a.characterId} id={a.id} onChange={() => setList(loadAnniversaries())} />
          </div>
        ))}
        <button type="button" className="env-btn is-quiet" onClick={async () => { setPush("预约中…"); setPush(await armCardPushes()); }}>检查离线通知</button>
        {push && <p role="status">{push}</p>}
      </main>
      {viewing && <Letter card={viewing} onClose={() => setViewing(undefined)} />}
    </section>
  );
}
