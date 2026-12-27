"use client";
import { useState } from "react";
import { ItemActions } from "./item-actions";
import { Envelope, LetterPaper, WaxSeal, WAXES } from "./envelope";
import { Chips, Desk, Who, useDraft } from "./desk";
import { loadCharacters } from "@/lib/character-storage";
import { createCapsule, loadCapsules, openCapsule } from "@/lib/time-capsule";

export function TimeCapsuleApp({ onBack, onNotice, only }: { onBack: () => void; onNotice?: (m: string) => void; /** 只看、只写给这个角色（情侣空间用） */ only?: string }) {
  const chars = loadCharacters();
  const [charId, setCharId] = useState(only ?? chars[0]?.id ?? "");
  const [letter, setLetter] = useDraft("capsule-draft-v1");
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [wax, setWax] = useState<string>(WAXES[0].id);
  const [opening, setOpening] = useState("");
  const [, setTick] = useState(0);
  const openAt = date ? new Date(`${date}T00:00:00`).getTime() : 0;

  const run = async (job: () => Promise<void>, done?: () => void) => {
    setBusy(true);
    try { await job(); done?.(); }
    catch (e) { onNotice?.(e instanceof Error ? e.message : "操作失败"); }
    finally { setBusy(false); setTick(t => t + 1); }
  };
  const SPANS = { "明天": 1, "一周后": 7, "一个月后": 30, "半年后": 182, "一年后": 365 } as const;
  const inDays = (n: number) => new Date(Date.now() + n * 86400000).toLocaleDateString("sv-SE");
  const who = (id: string) => chars.find(x => x.id === id)?.name ?? "已删除的角色";
  const dayText = (n: number) => new Date(n).toLocaleDateString("sv-SE");
  const daysLeft = (n: number) => Math.max(1, Math.ceil((n - Date.now()) / 86400000));

  return (
    <Desk title="时间胶囊" hint="各写一封信，到期再拆" onBack={onBack}>
        {!only && <Who value={charId} onChange={setCharId} />}
        <div className="env-desk">
          <textarea rows={6} aria-label="信的内容" value={letter} onChange={e => setLetter(e.target.value)} placeholder="写给以后的话…" />
          <input type="date" aria-label="开启日期" value={date} onChange={e => setDate(e.target.value)} />
          <Chips label="多久以后" options={Object.keys(SPANS) as (keyof typeof SPANS)[]}
            value={(Object.keys(SPANS) as (keyof typeof SPANS)[]).filter(k => inDays(SPANS[k]) === date)} onPick={k => setDate(inDays(SPANS[k]))} />
          <div className="env-waxes" role="group" aria-label="火漆颜色">
            {WAXES.map(w => (
              <button type="button" key={w.id} aria-label={w.label} aria-pressed={wax === w.id} onClick={() => setWax(w.id)}>
                <WaxSeal text="封" wax={w.id} size={40} />
              </button>
            ))}
          </div>
          <button type="button" className="env-btn" disabled={busy || !charId || !letter.trim() || openAt <= Date.now()}
            onClick={() => run(() => createCapsule(charId, letter.trim(), openAt, wax), () => setLetter(""))}>
            {busy && !opening ? "封缄中…" : "盖上火漆"}
          </button>
        </div>
        <div className="env-list">
          {loadCapsules().filter(c => !only || c.characterId === only).sort((a, b) => a.openAt - b.openAt).map(c => {
            const due = c.openAt <= Date.now();
            return (
              <div key={c.id} className="env-item">
                {c.reply ? (<>
                  <p className="env-title">{dayText(c.openAt)} 开启</p>
                  <LetterPaper heading="我当时写的" date={dayText(c.createdAt)} sign="我">{c.userLetter}</LetterPaper>
                  <LetterPaper heading={`${who(c.characterId)}当时写的`} date={dayText(c.createdAt)} sign={who(c.characterId)}>{c.charLetter}</LetterPaper>
                  <LetterPaper heading="拆开后的回应" date={dayText(c.openAt)} sign={who(c.characterId)}>{c.reply}</LetterPaper>
                </>) : (
                  <Envelope name={who(c.characterId)} wax={c.wax} busy={opening === c.id} disabled={busy}
                    note={due ? "到期了，点火漆拆开" : `还有 ${daysLeft(c.openAt)} 天`}
                    caption={`给 ${who(c.characterId)}，${dayText(c.openAt)} 开启`}
                    onOpen={due ? () => { setOpening(c.id); void run(() => openCapsule(c.id)).then(() => setOpening("")); } : undefined} />
                )}
                <ItemActions kind="capsule" characterId={c.characterId} id={c.id} onChange={() => setTick(t => t + 1)} />
              </div>
            );
          })}
        </div>
    </Desk>
  );
}
