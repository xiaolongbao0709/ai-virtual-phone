"use client";
import { useState, type ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import { kvGet, kvSet } from "@/lib/kv-db";
import { WaxSeal, waxFor } from "./envelope";

export function Desk({ title, hint, onBack, children }: { title: string; hint: string; onBack: () => void; children: ReactNode }) {
  return (
    <section className="diary-app env-room">
      <header className="diary-app-header">
        <button type="button" className="diary-icon-btn" onClick={onBack} aria-label="返回"><ChevronLeft size={20} /></button>
        <div><h1>{title}</h1><p>{hint}</p></div>
      </header>
      <main className="diary-home env-page">{children}</main>
    </section>
  );
}

/** 角色用火漆头像来选 */
export function Who({ value, onChange, disabled }: { value: string; onChange: (id: string) => void; disabled?: boolean }) {
  return (
    <div className="env-who" role="group" aria-label="选择角色">
      {loadCharacters().map(c => (
        <button type="button" key={c.id} disabled={disabled} aria-pressed={value === c.id} onClick={() => onChange(c.id)}>
          <WaxSeal text={[...c.name][0] ?? "?"} wax={waxFor(c.id)} size={48} /><span>{c.name}</span>
        </button>
      ))}
    </div>
  );
}

export function Chips<T extends string>({ label, options, value, onPick }: { label: string; options: readonly T[]; value: T[]; onPick: (v: T) => void }) {
  return (
    <div className="env-chips" role="group" aria-label={label}>
      {options.map(o => <button type="button" key={o} aria-pressed={value.includes(o)} onClick={() => onPick(o)}>{o}</button>)}
    </div>
  );
}

/** 没写完的草稿，退出再进来还在 */
export function useDraft(key: string) {
  const [text, setText] = useState(() => kvGet(key) || "");
  return [text, (v: string) => { setText(v); kvSet(key, v); }] as const;
}
