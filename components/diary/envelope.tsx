"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import "@/styles/envelope.css";

export const WAXES = [
  { id: "red", label: "朱红", color: "#9e2b2f" },
  { id: "green", label: "松绿", color: "#2f5d4a" },
  { id: "blue", label: "黛蓝", color: "#2c4470" },
  { id: "violet", label: "藤紫", color: "#6b4a7d" },
  { id: "gold", label: "古金", color: "#96722a" },
] as const;
export const waxColor = (id?: string) => (WAXES.find(w => w.id === id) ?? WAXES[0]).color;

/** 同一个角色总是用同一种火漆 */
export const waxFor = (key: string) => WAXES[[...key].reduce((n, c) => n + c.charCodeAt(0), 0) % WAXES.length].id;

const BLOB = "M50 3c9-1 14 6 23 8s18 7 18 17 8 15 6 25-9 13-11 22-11 17-21 17-15 7-25 4-13-9-22-13S3 71 6 61 2 42 9 34s6-19 16-22S41 4 50 3Z";

export function WaxSeal({ text, wax, size = 64 }: { text: string; wax?: string; size?: number }) {
  return (
    <svg className="env-seal" viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
      <path d={BLOB} fill={waxColor(wax)} />
      <path d={BLOB} fill="none" stroke="rgba(0,0,0,.22)" strokeWidth="3" />
      <circle cx="50" cy="50" r="30" fill="rgba(0,0,0,.1)" stroke="rgba(0,0,0,.28)" strokeWidth="2.5" />
      <circle cx="50" cy="51.5" r="30" fill="none" stroke="rgba(255,255,255,.25)" strokeWidth="1.5" />
      <ellipse cx="34" cy="22" rx="17" ry="7" fill="rgba(255,255,255,.22)" transform="rotate(-25 34 22)" />
      <text x="50" y="63" textAnchor="middle" fontSize="36" fill="rgba(0,0,0,.35)">{text}</text>
      <text x="50" y="61.5" textAnchor="middle" fontSize="36" fill="rgba(255,255,255,.72)">{text}</text>
    </svg>
  );
}

type EnvelopeProps = {
  name: string; wax?: string; note: string; caption?: ReactNode;
  opened?: boolean; disabled?: boolean; busy?: boolean;
  /** 传了就能点；animate 为 true 时先播放拆封动画 */
  onOpen?: () => void; animate?: boolean;
};

export function Envelope({ name, wax, note, caption, opened, disabled, busy, onOpen, animate }: EnvelopeProps) {
  const [breaking, setBreaking] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const seal = <WaxSeal text={[...name][0] ?? "信"} wax={wax} />;
  const click = () => {
    if (!animate) return onOpen?.();
    setBreaking(true);
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    timer.current = window.setTimeout(() => onOpen?.(), still ? 0 : 900);
  };
  return (
    <button type="button" className={`env${opened || breaking ? " is-open" : ""}`} onClick={click}
      disabled={disabled || breaking || busy || !onOpen} aria-label={`${note}，${name}`}>
      <span className="env-stage">
        <span className="env-back" />
        <span className="env-sheet" />
        <span className="env-pocket" />
        <span className="env-flap" />
        <span className="env-note">{busy ? "拆封中…" : note}</span>
        {!opened && <span className="env-wax">
          <span className="env-half env-half-l">{seal}</span>
          <span className="env-half env-half-r">{seal}</span>
        </span>}
      </span>
      {caption && <span className="env-caption">{caption}</span>}
    </button>
  );
}

export function LetterPaper({ heading, date, stamp, children, sign }: { heading: string; date: string; stamp?: string; children: ReactNode; sign: string }) {
  return (
    <article className="env-paper">
      <div className="env-paper-top">
        <span className="env-postmark">{date.replaceAll("-", ".")}</span>
        {stamp && <span className="env-stamp">{stamp}</span>}
      </div>
      <h2>{heading}</h2>
      <p>{children}</p>
      <footer>{sign}</footer>
    </article>
  );
}
