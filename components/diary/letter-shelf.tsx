"use client";
import { useState } from "react";
import { kvGet, kvSet } from "@/lib/kv-db";
import { loadLetters, patchLetter, type Letter } from "@/lib/letters";
import "@/styles/bookshelf.css";

/** 固定的几本；自建的书不能和它们重名 */
export const FIXED = ["散信", "收藏", "胶囊", "节日卡片", "归档"];
const COLORS = ["#7c2f33", "#2f5d4a", "#2c4470", "#6b4a7d", "#8a6322", "#455a64", "#8d4a5b"];
const hash = (s: string) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);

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
  for (let i = 0; i < items.length || rows.length < 2; i += 6) rows.push(items.slice(i, i + 6));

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
              const count = book === "胶囊" ? capsules : book === "节日卡片" ? cards : mine.length;
              const h = hash(book);
              return (
                <button type="button" key={book} className="shelf-book" aria-pressed={open === book} onClick={() => { setNaming(null); onOpen(open === book ? "" : book); }}
                  style={{ width: 36 + Math.min(count, 12), height: 112 + h % 26, background: COLORS[h % COLORS.length] }}>
                  {mine.some(l => l.unread) && <i aria-label="有新回信" />}
                  <span className="shelf-name">{book}</span>
                  <small>{count}</small>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      {naming ? <div className="env-desk">
        <input aria-label="书名" placeholder="书脊上写什么（如：生日）" maxLength={6} value={name} onChange={e => setName(e.target.value)} />
        <button type="button" className="env-btn" disabled={!name.trim() || taken} onClick={done}>{naming === "new" ? "放上书架" : "改好了"}</button>
        <button type="button" className="env-btn is-quiet" onClick={() => setNaming(null)}>取消</button>
      </div> : open ? <div className="shelf-title env-chips">
        <b>《{open}》</b>
        {custom && <>
          <button type="button" onClick={() => { setNaming("rename"); setName(open); }}>改书名</button>
          <button type="button" onClick={() => { if (window.confirm("撤掉这本书？里面的信会回到散信，不会删除。")) { changeBook(id, open); onOpen("散信"); } }}>撤掉</button>
        </>}
      </div> : <span className="env-hint">点一本书抽出来看，点 ＋ 添一本新的</span>}
    </>
  );
}
