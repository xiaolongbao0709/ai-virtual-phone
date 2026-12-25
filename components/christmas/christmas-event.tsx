"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Who } from "../diary/desk";
import { Envelope, LetterPaper, waxFor } from "../diary/envelope";
import { loadChatMessages, loadChatSessions, pushChatMessage, updateChatMessage } from "@/lib/chat-storage";
import { loadCharacters } from "@/lib/character-storage";
import { isKvHydrated, kvGet, kvSet } from "@/lib/kv-db";
import { ask } from "@/lib/time-capsule";
import { mountChristmasTree } from "@/lib/christmas-tree";
import { ItemActions } from "../diary/item-actions";
import { Card, isChristmasCard, loadCards, openCard, writeChristmasCard } from "@/lib/holiday-cards";
import "@/styles/envelope.css";
import "@/styles/christmas.css";

type XmasLetter = { id: string; year: number; characterId: string; body: string; reply: string; bodyMsg?: string; replyMsg?: string };
const KEY = "xmas-letters-v1";
const SEEN = "xmas-seen-year";

/** 每年 12 月 20–31 日，当年还没弹过 */
export function shouldPopChristmas(now = new Date()) {
  return isKvHydrated() && now.getMonth() === 11 && now.getDate() >= 20 && kvGet(SEEN) !== String(now.getFullYear());
}

const load = (): XmasLetter[] => { try { return JSON.parse(kvGet(KEY) || "[]"); } catch { return []; } };

/** 正在回信的信，关掉界面再打开也不会重复请求 */
const writing = new Set<string>();

const directSessions = () => loadChatSessions().filter(s => !s.isGroup).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
const nameOf = (id: string) => loadCharacters().find(c => c.id === id)?.name ?? "TA";
/** 最近聊过的角色；都没聊过就取第一个 */
const favorite = () => {
  const chars = loadCharacters();
  const recent = directSessions().find(s => chars.some(c => c.id === s.contactId) && loadChatMessages(s.id, 1).length);
  return recent?.contactId ?? chars[0]?.id ?? "";
};

/** 把信和回信记进与 TA 的聊天；重写回信时改原消息 */
function syncChat(letter: XmasLetter, reply: string): Partial<XmasLetter> {
  const session = directSessions().find(s => s.contactId === letter.characterId);
  if (!session) return {};
  const bodyMsg = letter.bodyMsg ?? pushChatMessage({ sessionId: session.id, role: "user", content: `【圣诞信】${letter.body}` }).id;
  const content = `【圣诞回信】${reply}`;
  const replyMsg = letter.replyMsg && updateChatMessage(letter.replyMsg, { content })
    ? letter.replyMsg : pushChatMessage({ sessionId: session.id, role: "assistant", content }).id;
  return { bodyMsg, replyMsg };
}

/** 参考图里的同心线花朵，带锚点 */
function Flower() {
  const petals = [0, 68, 140, 216, 290];
  const petal = "M0 0C-34-22-62-78-34-104Q-16-118 0-98Q16-118 34-104C62-78 34-22 0 0Z";
  return (
    <svg className="xm-flower" viewBox="-130 -130 260 380" aria-hidden="true">
      <clipPath id="xm-petals">{petals.map(a => <path key={a} d={petal} transform={`rotate(${a})`} />)}<path d="M-6 0H8L14 250H0Z" /></clipPath>
      <g clipPath="url(#xm-petals)" fill="none" stroke="#161412">
        {Array.from({ length: 62 }, (_, i) => <circle key={i} r={3 + i * 4.2} strokeWidth={Math.max(0.7, 3.6 - i * 0.12)} />)}
      </g>
      {petals.map(a => (
        <g key={a} transform={`rotate(${a})`}>
          <path d={petal} fill="none" stroke="#161412" strokeWidth=".8" />
          {[[-44, -50], [-34, -104], [0, -98], [34, -104], [44, -50]].map(([x, y]) => <rect key={`${x}${y}`} x={x - 3} y={y - 3} width="6" height="6" fill="#fff" stroke="#161412" strokeWidth=".8" />)}
        </g>
      ))}
    </svg>
  );
}

function Entry({ letter, no, onChange, onDelete }: { letter: XmasLetter; no: number; onChange: (patch: Partial<XmasLetter>) => void; onDelete: () => void }) {
  const [busy, setBusy] = useState(writing.has(letter.id));
  const [error, setError] = useState("");
  const [armed, setArmed] = useState(false);
  const name = loadCharacters().find(c => c.id === letter.characterId)?.name ?? "TA";
  const [shown, setShown] = useState<number>();
  useEffect(() => {
    if (shown === undefined) return;
    if (shown >= letter.reply.length) { setShown(undefined); return; }
    const t = window.setTimeout(() => setShown(shown + 2), 60);
    return () => clearTimeout(t);
  }, [shown, letter.reply]);
  const reply = async () => {
    if (writing.has(letter.id)) return;
    writing.add(letter.id); setBusy(true); setError("");
    try {
      const text = await ask(letter.characterId, `圣诞节你收到了我写给你的这封信，请以你的身份回一封信，约 200 字，不要编造没发生过的事。只输出回信正文。\n\n${letter.body}`);
      // 请求期间可能被删掉了，删掉的信不再写进聊天
      const current = load().find(l => l.id === letter.id);
      if (!current) return;
      onChange({ reply: text, ...syncChat(current, text) });
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) setShown(0);
    } catch (e) { setError(e instanceof Error ? e.message : "回信没写成，请再试一次"); }
    finally { writing.delete(letter.id); setBusy(false); }
  };
  return (
    <article className="xm-entry">
      <h3>To {name}<span>（{String(no).padStart(2, "0")}）{letter.year}</span></h3>
      <p>{letter.body}</p>
      {letter.reply && <blockquote>{shown === undefined ? letter.reply : letter.reply.slice(0, shown)}<cite>{name}</cite></blockquote>}
      {error && <p role="alert">{error}</p>}
      <div className="xm-links">
        <button type="button" disabled={busy} onClick={reply}>{busy ? "TA 正在回信…" : letter.reply ? "重写回信" : "请 TA 回信"}</button>
        <button type="button" onBlur={() => setArmed(false)} onClick={() => (armed ? onDelete() : setArmed(true))}>{armed ? "再点一次删除" : "删除"}</button>
      </div>
    </article>
  );
}

function Unseal({ letter }: { letter: Card }) {
  const [open, setOpen] = useState(false);
  const name = nameOf(letter.characterId);
  return open
    ? <LetterPaper heading="圣诞快乐" date={letter.date} stamp="🎄" sign={name}>{letter.text}</LetterPaper>
    : <Envelope name={name} wax={waxFor(letter.characterId)} note="点火漆拆信" caption={`${name} 寄来一封信`} animate onOpen={() => setOpen(true)} />;
}

export function ChristmasEvent({ onClose }: { onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [writingPage, setWritingPage] = useState(false);
  const [letters, setLetters] = useState(load);
  const [id, setId] = useState(() => loadCharacters()[0]?.id ?? "");
  const [body, setBody] = useState(() => kvGet("xmas-draft") || "");

  useEffect(() => { kvSet(SEEN, String(new Date().getFullYear())); }, []);
  const loadTa = () => loadCards().filter(c => isChristmasCard(c) && !c.removed).reverse();
  const [ta, setTa] = useState(loadTa);
  const [taError, setTaError] = useState("");
  const [reading, setReading] = useState<Card>();
  const [taId] = useState(favorite);
  const year = new Date().getFullYear();
  const mine = ta.find(l => l.date.startsWith(`${year}-`));
  const fetchTa = () => {
    if (!taId) return;
    setTaError("");
    writeChristmasCard(taId).then(() => setTa(loadTa()), e => setTaError(e instanceof Error ? e.message : "TA 的信没写成"));
  };
  // 只在节日期间自动写；其他时候进来只看旧信
  useEffect(() => { const d = new Date(); if (d.getMonth() === 11 && d.getDate() >= 20) fetchTa(); }, []);
  useEffect(() => (!writingPage && canvas.current ? mountChristmasTree(canvas.current, taId ? nameOf(taId) : "") : undefined), [writingPage, taId]);
  const read = (letter: Card) => { openCard(letter.id); setTa(loadTa()); setReading(letter); };

  // 基于存储里的最新列表修改，回信晚到也不会覆盖别的改动
  const update = (fn: (list: XmasLetter[]) => XmasLetter[]) => { const next = fn(load()); kvSet(KEY, JSON.stringify(next)); setLetters(next); };
  const send = () => {
    update(list => [{ id: crypto.randomUUID(), year: new Date().getFullYear(), characterId: id, body: body.trim(), reply: "" }, ...list]);
    setBody(""); kvSet("xmas-draft", "");
  };

  return createPortal(
    <div className="xm" role="dialog" aria-modal="true" aria-label="圣诞来信">
      {!writingPage && (
        <div className="xm-tree">
          <canvas ref={canvas} aria-label="旋转的圣诞粒子树" />
          <button type="button" className="xm-close" onClick={onClose}>关闭</button>
          <div className="xm-foot">
            {mine && <button type="button" className="xm-mail" onClick={() => read(mine)}>{mine.opened ? "再读 TA 的信" : `✉ ${nameOf(mine.characterId)} 寄来一封信`}</button>}
            {!mine && taError && <button type="button" className="xm-mail" onClick={fetchTa}>{taError}，点此重试</button>}<button type="button" onClick={() => setWritingPage(true)}>给 TA 写信</button><p>点一下散开，左右拖动旋转</p></div>
        </div>
      )}
        <div className="xm-page" hidden={!writingPage}>
          <button type="button" className="xm-back" onClick={() => setWritingPage(false)}>回到圣诞树</button>
          <header className="xm-cover">
            <div>
              <h2>Winter Letters</h2>
              <i className="xm-rule" />
              <p>雪落下来之前<br />把想说的话写给 TA</p>
              <p lang="en">Write to them before<br />the snow settles.</p>
              <small>（01）</small>
            </div>
            <figure><img src="/christmas/orchid.jpg" alt="黑白蝴蝶兰" /></figure>
          </header>
          <section className="xm-write">
            <Flower />
            <b className="xm-word" aria-hidden="true">愛</b>
            <h3>Dear you,<span>（02）</span></h3>
            {id ? (<>
              <Who value={id} onChange={setId} />
              <textarea aria-label="你的信" rows={7} placeholder="见字如面。" value={body} onChange={e => { setBody(e.target.value); kvSet("xmas-draft", e.target.value); }} />
              <button type="button" className="xm-send" disabled={!body.trim()} onClick={send}>寄出</button>
            </>) : <p>先添加一个角色，才能写信。</p>}
          </section>
          <aside className="xm-quote"><i /><p>雪会停，<br />写下来的话会留着。</p><p lang="en">Snow stops.<br />Words stay.</p><i /></aside>
          {ta.filter(l => l.opened).map(l => (
            <article key={l.id} className="xm-entry">
              <h3>From {nameOf(l.characterId)}<span>{l.date.slice(0, 4)}</span></h3>
              <p>{l.text}</p>
              <ItemActions kind="card" characterId={l.characterId} id={l.id} onChange={() => setTa(loadTa())} />
            </article>
          ))}
          {letters.map((l, i) => (
            <Entry key={l.id} letter={l} no={letters.length - i}
              onChange={patch => update(list => list.map(x => (x.id === l.id ? { ...x, ...patch } : x)))}
              onDelete={() => update(list => list.filter(x => x.id !== l.id))} />
          ))}
        </div>
      {reading && (
        <div className="env-overlay" role="dialog" aria-modal="true" aria-label="TA 的圣诞信">
          <div className="env-overlay-body">
            <Unseal letter={reading} />
            <div className="env-actions"><button type="button" className="env-btn is-quiet" onClick={() => setReading(undefined)}>收好</button></div>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
