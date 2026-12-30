"use client";
import { useState } from "react";
import { kvGet, kvSet } from "@/lib/kv-db";
import { loadCharacters } from "@/lib/character-storage";
import { loadLetters, patchLetter, type Letter } from "@/lib/letters";
import "@/styles/bookshelf.css";

/** 固定的几本；自建的书不能和它们重名 */
export const FIXED = ["散信", "收藏", "胶囊", "节日卡片", "归档"];
// 固定的几本各有一色，自建的书按顺序取另一组，相邻不撞色
const FIXED_COLORS: Record<string, string> = { 散信: "#8a6322", 收藏: "#8d4a5b", 胶囊: "#2c4470", 节日卡片: "#7c2f33", 归档: "#4f5559" };
const COLORS = ["#2f5d4a", "#6b4a7d", "#a05a32", "#2f6670", "#63702f", "#3d3a66", "#8c3b3b"];
const hash = (s: string) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);

function Plant() {
  return (
    <svg className="shelf-plant" width="40" height="66" viewBox="0 0 40 66" aria-hidden="true">
      <path d="M20 42C4 36 4 22 6 18c10 3 15 12 14 24M20 42c16-7 17-22 14-28-11 4-16 15-14 28M20 42C12 26 16 10 21 2c8 11 7 27-1 40" fill="#6f9a6a" />
      <path d="M8 42h24l-4 24H12Z" fill="#b5653f" /><path d="M7 40h26v6H7Z" fill="#c97a52" />
    </svg>
  );
}

const key = (id: string) => `letter-books:${id}`;
/** 自建的书：包括空书，以及旧版信匣里已有的分类 */
export function loadBooks(id: string): string[] {
  let saved: string[] = [];
  try { saved = JSON.parse(kvGet(key(id)) || "[]"); } catch {}
  return [...new Set([...saved, ...loadLetters().flatMap(l => l.characterId === id && l.box ? [l.box] : [])])];
}
export const addBook = (id: string, name: string) => kvSet(key(id), JSON.stringify([...new Set([...loadBooks(id), name])]));
/** 改名；不传新名字就是撤掉这本书，里面的信回到散信 */
function changeBook(id: string, from: string, to?: string) {
  const books = loadBooks(id).flatMap(b => b === from ? (to ? [to] : []) : [b]);
  loadLetters().filter(l => l.characterId === id && l.box === from).forEach(l => patchLetter(l.id, { box: to }));
  kvSet(key(id), JSON.stringify(books));
}

export const inBook = (l: Letter, book: string) =>
  book === "归档" ? !!l.archived : book === "收藏" ? !!l.star : !l.archived && (book === "散信" ? !l.box : l.box === book);

export function Bookshelf({ id, letters, capsules, cards, open, onOpen }: {
  id: string; letters: Letter[]; capsules: number; cards: number; open: string; onOpen: (book: string) => void;
}) {
  const [naming, setNaming] = useState<"new" | "rename" | null>(null);
  const [name, setName] = useState("");
  const books = loadBooks(id);
  const custom = books.includes(open);
  const taken = FIXED.includes(name.trim()) || books.includes(name.trim());
  const items = [...FIXED.slice(0, 1), ...books, ...FIXED.slice(1), "+"];
  const rows: string[][] = [];
  for (let i = 0; i < items.length; i += 6) rows.push(items.slice(i, i + 6));
  // 最后一层留出摆件的位置
  if (rows.length < 2 || rows[rows.length - 1].length > 3) rows.push([]);
  const character = loadCharacters().find(c => c.id === id);
  const face = character?.avatar ? <img src={character.avatar} alt="" /> : <span>{[...(character?.name ?? "信")][0]}</span>;
  const colorOf = (book: string) => FIXED_COLORS[book] ?? COLORS[Math.max(0, books.indexOf(book)) % COLORS.length];
  const countOf = (book: string) => book === "胶囊" ? capsules : book === "节日卡片" ? cards : letters.filter(l => inBook(l, book)).length;

  const done = () => {
    const next = name.trim();
    if (naming === "rename") changeBook(id, open, next); else addBook(id, next);
    setNaming(null); setName(""); onOpen(next);
  };

  return (
    <>
      <div className="shelf">
        {rows.map((row, i) => (
          <div key={i} className="shelf-row">
            {row.map(book => {
              if (book === "+") return <button type="button" key={book} className="shelf-add" aria-label="添一本新书" onClick={() => { setNaming("new"); setName(""); }}>＋</button>;
              const mine = letters.filter(l => inBook(l, book));
              const count = countOf(book);
              const h = hash(book);
              return (
                <button type="button" key={book} className="shelf-book" aria-pressed={open === book} onClick={() => { setNaming(null); onOpen(open === book ? "" : book); }}
                  style={{ width: 36 + Math.min(count, 12), height: 112 + h % 26, background: colorOf(book) }}>
                  {mine.some(l => l.unread) && <i aria-label="有新回信" />}
                  <span className="shelf-name">{book}</span>
                  <small>{count}</small>
                </button>
              );
            })}
            {i === rows.length - 1 && <div className="shelf-decor" aria-hidden="true"><div className="shelf-frame">{face}</div><Plant /></div>}
          </div>
        ))}
      </div>
      {naming ? <div className="env-desk">
        <input aria-label="书名" placeholder="书脊上写什么（如：生日）" maxLength={6} value={name} onChange={e => setName(e.target.value)} />
        <button type="button" className="env-btn" disabled={!name.trim() || taken} onClick={done}>{naming === "new" ? "放上书架" : "改好了"}</button>
        <button type="button" className="env-btn is-quiet" onClick={() => setNaming(null)}>取消</button>
      </div> : open ? <>
        <div className="shelf-cover" style={{ background: colorOf(open) }}>
          {face}
          <div><b>{open}</b><small>{character?.name ?? "TA"} · {countOf(open)} {open === "胶囊" ? "个" : open === "节日卡片" ? "张" : "封"}</small></div>
        </div>
        {custom && <div className="env-chips">
          <button type="button" onClick={() => { setNaming("rename"); setName(open); }}>改书名</button>
          <button type="button" onClick={() => { if (window.confirm("撤掉这本书？里面的信会回到散信，不会删除。")) { changeBook(id, open); onOpen("散信"); } }}>撤掉</button>
        </div>}
      </> : <span className="env-hint">点一本书抽出来看，点 ＋ 添一本新的</span>}
    </>
  );
}
