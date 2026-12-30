"use client";
import { useState, type ReactNode } from "react";
import { loadCharacters } from "@/lib/character-storage";
import { kvGet, kvSet } from "@/lib/kv-db";
import { WaxSeal, waxFor } from "./envelope";

const PAGES: Record<string, [number, string]> = { 交换日记: [1, "Diary"], 时间胶囊: [2, "Time Capsule"], 愿望清单: [3, "Wish List"], 合照机: [4, "Photo Booth"], 节日卡片: [5, "Holiday"], 关系年报: [6, "Annual"], 信箱: [7, "Letters"] };

export function Desk({ title, hint, onBack, children }: { title: string; hint: string; onBack: () => void; children: ReactNode }) {
  const [no, en] = PAGES[title] ?? [0, title];
  return (
    <section className={`diary-app env-room ks ks-${no}`}>
      <header className="ks-head">
        <div className="ks-bar"><button type="button" onClick={onBack} aria-label="返回">‹</button><span>（0{no}）</span></div>
        <h1>{en}</h1>
        <p>{title} · {hint}</p>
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
export function useDraft(base: string, characterId: string) {
  const key = `${base}:${characterId}`;
  const [, setTick] = useState(0);
  // 旧版本所有角色共用一份草稿，归到第一次打开的角色名下
  const old = kvGet(base);
  if (characterId && old) { if (!kvGet(key)) kvSet(key, old); kvSet(base, ""); }
  return [kvGet(key) || "", (v: string) => { kvSet(key, v); setTick(t => t + 1); }] as const;
}

/** 手记各页共用上次选的角色，切换页面不用重选 */
export function useCharacter(only?: string) {
  const [id, setId] = useState(() => {
    const list = loadCharacters();
    const last = kvGet("diary-last-character");
    return only ?? (list.some(c => c.id === last) ? last! : list[0]?.id ?? "");
  });
  return [id, (v: string) => { setId(v); kvSet("diary-last-character", v); }] as const;
}
