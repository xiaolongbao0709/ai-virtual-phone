"use client";
import { useEffect, useState } from "react";
import { Chips, Desk, useDraft } from "./desk";
import { CapsuleList } from "./time-capsule-app";
import { ItemActions } from "./item-actions";
import { isChristmasCard, loadCards } from "@/lib/holiday-cards";
import { LetterPaper, WaxSeal, waxFor } from "./envelope";
import { loadCharacters } from "@/lib/character-storage";
import { kvGet, kvSet } from "@/lib/kv-db";
import { answerLetter, deleteLetter, editLetter, forgetLetter, isAnswering, isLetterRemembered, loadLetters, patchLetter, rememberLetter, sendLetter, type Letter } from "@/lib/letters";

const PAPERS = { 米白: "#fffdf8", 樱粉: "#fbecef", 雾蓝: "#e8eff5", 浅草: "#edf3e6", 旧纸: "#efe3c8" } as const;
type Paper = keyof typeof PAPERS;

export function LettersApp({ onBack }: { onBack: () => void }) {
  const chars = loadCharacters();
  const [charId, setCharId] = useState("");
  const char = chars.find(c => c.id === charId);
  if (char) return <Mailbox key={char.id} id={char.id} name={char.name} onBack={() => setCharId("")} />;

  const all = loadLetters();
  return (
    <Desk title="信箱" hint="每个人一只，单独收着" onBack={onBack}>
      {!chars.length && <div className="env-card"><p>还没有角色。添加角色后就能写信了。</p></div>}
      {chars.map(c => {
        const mine = all.filter(l => l.characterId === c.id);
        const unread = mine.filter(l => l.unread).length;
        return (
          <button type="button" key={c.id} className="env-card" onClick={() => setCharId(c.id)}
            style={{ display: "flex", alignItems: "center", gap: 14, textAlign: "left", cursor: "pointer" }}>
            <WaxSeal text={[...c.name][0] ?? "信"} wax={waxFor(c.id)} size={48} />
            <span><b>{c.name}</b><br /><small>{unread ? `${unread} 封新回信` : mine.length ? `${mine.length} 封信` : "写第一封信"}</small></span>
          </button>
        );
      })}
    </Desk>
  );
}

function Mailbox({ id, name, onBack }: { id: string; name: string; onBack: () => void }) {
  const [tab, setTab] = useState<"写信" | "信匣" | "胶囊" | "节日卡片">(() => loadLetters().some(l => l.characterId === id && l.unread) ? "信匣" : "写信");
  const [title, setTitle] = useDraft("letter-title", id);
  const [body, setBody] = useDraft("letter-body", id);
  const [paper, setPaper] = useState<Paper>(() => (kvGet(`letter-paper:${id}`) as Paper) || "米白");
  const [filter, setFilter] = useState("全部");
  const [openId, setOpenId] = useState("");
  const [, setTick] = useState(0);
  const refresh = () => setTick(t => t + 1);
  useEffect(() => { const timer = window.setInterval(refresh, 2000); return () => window.clearInterval(timer); }, []);

  const mine = loadLetters().filter(l => l.characterId === id).sort((a, b) => b.createdAt - a.createdAt);
  const boxes = [...new Set(mine.flatMap(l => l.box ? [l.box] : []))];
  const filters = ["全部", "收藏", ...boxes, "归档"];
  const current = filters.includes(filter) ? filter : "全部";
  const shown = mine.filter(l => current === "归档" ? l.archived : current === "收藏" ? l.star : current === "全部" ? !l.archived : l.box === current && !l.archived);
  const color = PAPERS[paper] ?? PAPERS.米白;
  const cards = loadCards().filter(c => c.characterId === id && !c.removed && !isChristmasCard(c)).reverse();
  const sealed = cards.filter(c => !c.opened).length;

  return (
    <Desk title="信箱" hint={`和${name}的往来`} onBack={onBack}>
      <Chips label="页面" options={["写信", "信匣", "胶囊", "节日卡片"] as const} value={[tab]} onPick={setTab} />
      {tab === "写信" ? <>
        <div className="env-desk" style={{ background: color }}>
          <span>给 {name}：</span>
          <input aria-label="信的标题" placeholder="标题（可不填）" maxLength={30} value={title} onChange={e => setTitle(e.target.value)} />
          <textarea rows={12} aria-label="信的内容" placeholder="见字如面…" value={body} onChange={e => setBody(e.target.value)} />
          <span className="env-hint">草稿自动保存</span>
          <button type="button" className="env-btn" disabled={!body.trim()}
            onClick={() => { sendLetter(id, title.trim(), body.trim()); setTitle(""); setBody(""); setFilter("全部"); setTab("信匣"); }}>寄给{name}</button>
        </div>
        <span className="env-hint">信纸</span>
        <Chips label="信纸" options={Object.keys(PAPERS) as Paper[]} value={[paper]} onPick={p => { setPaper(p); kvSet(`letter-paper:${id}`, p); }} />
      </> : tab === "胶囊" ? <CapsuleList characterId={id} />
      : tab === "节日卡片" ? <>
        {sealed > 0 && <div className="env-card"><p>还有 {sealed} 张没拆，去「节日卡片」点开它。</p></div>}
        {!cards.length && <div className="env-card"><p>还没有收到过 TA 的节日卡片。</p></div>}
        {cards.filter(c => c.opened).map(c => <div key={c.id}>
          <LetterPaper heading={c.title} date={c.date} stamp={c.icon} sign={name}>{c.text}</LetterPaper>
          <ItemActions kind="card" characterId={id} id={c.id} onChange={refresh} />
        </div>)}
      </> : <>
        <Chips label="分类" options={filters} value={[current]} onPick={setFilter} />
        {!shown.length && <div className="env-card"><p>这里还没有信。</p></div>}
        {shown.map(l => <LetterItem key={l.id} letter={l} name={name} color={color} boxes={boxes} open={openId === l.id}
          answered={mine.some(x => x.replyTo === l.id)} onChange={refresh}
          onToggle={() => { setOpenId(openId === l.id ? "" : l.id); if (l.unread) patchLetter(l.id, { unread: false }); }} />)}
      </>}
    </Desk>
  );
}

function LetterItem({ letter: l, name, color, boxes, open, answered, onToggle, onChange }: {
  letter: Letter; name: string; color: string; boxes: string[]; open: boolean; answered: boolean; onToggle: () => void; onChange: () => void;
}) {
  const [edit, setEdit] = useState<{ title: string; text: string } | null>(null);
  const [boxing, setBoxing] = useState(false);
  const [newBox, setNewBox] = useState("");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { if (open) void isLetterRemembered(l).then(setSaved); }, [open, l.id]);
  const run = async (job: () => unknown) => {
    try { setError(""); await job(); } catch (e) { setError(e instanceof Error ? e.message : "操作失败"); }
    onChange();
  };
  const date = new Date(l.createdAt).toLocaleDateString("zh-CN");
  const who = l.from === "user" ? "我" : name;
  const move = (box?: string) => { patchLetter(l.id, { box }); setBoxing(false); setNewBox(""); onChange(); };
  const answering = isAnswering(l.id);

  return (
    <div className="env-card" style={{ background: color }}>
      <button type="button" onClick={onToggle} aria-expanded={open}
        style={{ display: "block", width: "100%", border: 0, background: "none", color: "inherit", textAlign: "left", padding: 0 }}>
        <b>{l.unread && "● "}{l.star && "★ "}{l.title || l.text.slice(0, 16)}</b><br />
        <small>{who}寄出 · {date}{l.box && ` · ${l.box}`}{answering && ` · ${name}正在回信…`}</small>
      </button>
      {l.from === "user" && !answered && !answering && <>
        {l.error && <p role="alert">{l.error}</p>}
        <button type="button" className="env-btn is-quiet" onClick={() => { void answerLetter(l.id); onChange(); }}>请{name}回信</button>
      </>}
      {open && (edit ? <div className="env-desk" style={{ background: color }}>
        <input aria-label="标题" value={edit.title} onChange={e => setEdit({ ...edit, title: e.target.value })} />
        <textarea rows={10} aria-label="正文" value={edit.text} onChange={e => setEdit({ ...edit, text: e.target.value })} />
        <button type="button" className="env-btn" disabled={!edit.text.trim()} onClick={() => run(async () => { await editLetter(l, edit.title.trim(), edit.text.trim()); setEdit(null); })}>保存</button>
        <button type="button" className="env-btn is-quiet" onClick={() => setEdit(null)}>取消</button>
      </div> : <>
        <LetterPaper heading={l.title || "无题"} date={date} sign={who}>{l.text}</LetterPaper>
        <div className="env-chips">
          <button type="button" onClick={() => setEdit({ title: l.title, text: l.text })}>编辑</button>
          <button type="button" aria-pressed={!!l.star} onClick={() => run(() => patchLetter(l.id, { star: !l.star }))}>{l.star ? "已收藏" : "收藏"}</button>
          <button type="button" aria-pressed={boxing} onClick={() => setBoxing(v => !v)}>收进信匣</button>
          <button type="button" onClick={() => run(() => patchLetter(l.id, { archived: !l.archived }))}>{l.archived ? "移出归档" : "归档"}</button>
          <button type="button" onClick={() => run(async () => { await (saved ? forgetLetter(l) : rememberLetter(l)); setSaved(!saved); })}>{saved ? "撤销记忆" : "记入记忆"}</button>
          <button type="button" onClick={() => { if (window.confirm("删除后无法恢复，确定？")) void run(() => deleteLetter(l)); }}>删除</button>
        </div>
        {boxing && <div className="env-chips">
          {boxes.map(b => <button type="button" key={b} aria-pressed={l.box === b} onClick={() => move(b)}>{b}</button>)}
          {l.box && <button type="button" onClick={() => move(undefined)}>移出信匣</button>}
          <input aria-label="新信匣名称" placeholder="新信匣名称" maxLength={10} value={newBox} onChange={e => setNewBox(e.target.value)} />
          <button type="button" disabled={!newBox.trim() || ["全部", "收藏", "归档"].includes(newBox.trim())} onClick={() => move(newBox.trim())}>建好并放入</button>
        </div>}
      </>)}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
