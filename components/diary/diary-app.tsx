"use client";

import { loadSulk, setSulkEnabled } from "@/lib/sulk";
import { MoodPanel } from "./mood-panel";
import { ExchangeDiaryApp } from "./exchange-diary-app";
import { WishlistApp } from "./wishlist-app";
import { TimeCapsuleApp } from "./time-capsule-app";
import { loadPages } from "@/lib/exchange-diary";
import { loadCapsules } from "@/lib/time-capsule";
import { loadWishes } from "@/lib/wishlist";
import { loadCharacters } from "@/lib/character-storage";
import { LettersApp } from "./letters-app";
import { loadLetters } from "@/lib/letters";
import { useState } from "react";
import { HolidayCardApp } from "@/components/holiday-cards";
import { PhotoBoothApp } from "./photo-booth-app";
import { KeepsakeApp } from "./keepsake-apps";
import { BookOpenText, Mail, Camera, BarChart3, ChevronLeft, ChevronRight, Gift, Hourglass, ListChecks, NotebookPen } from "lucide-react";

import { DiaryEntriesApp } from "./diary-entries-app";

type DiaryAppProps = {
  onClose: () => void;
  onNotice?: (message: string) => void;
};

type DiaryView = "letters" | "exchange" | "wishlist" | "capsule" | "booth" | "report" | "holiday" | "home" | "entries";

const ENTRIES = [
  { view: "letters", label: "信箱", hint: "给每个人单独写信", Icon: Mail },
  { view: "exchange", label: "交换日记", hint: "一人一篇，轮流写", Icon: NotebookPen },
  { view: "capsule", label: "时间胶囊", hint: "各写一封信，到期再拆", Icon: Hourglass },
  { view: "wishlist", label: "愿望清单", hint: "聊天里说过的“下次”", Icon: ListChecks },
  { view: "booth", label: "合照机", hint: "和 TA 拍一张大头贴", Icon: Camera },
  { view: "report", label: "关系年报", hint: "这一年聊过、听过的", Icon: BarChart3 },
  { view: "holiday", label: "节日卡片", hint: "节日里的心意", Icon: Gift },
] as const;

export function DiaryApp({ onClose, onNotice }: DiaryAppProps) {
  const [view, setView] = useState<DiaryView>("home");
  const [sulkOn, setSulkOn] = useState(() => loadSulk().enabled);
  const now = new Date();

  // 首页直接写出有什么在等着处理；没有就显示原来的说明
  const status = (target: DiaryView) => {
    if (view !== "home") return "";
    const ids = new Set(loadCharacters().map(c => c.id));
    if (target === "letters") {
      const unread = loadLetters().filter(l => l.unread && ids.has(l.characterId)).length;
      return unread ? `${unread} 封新回信` : "";
    }
    if (target === "exchange") {
      const pages = loadPages().filter(p => ids.has(p.characterId));
      const failed = pages.filter(p => p.author === "user" && !p.replied && p.error).length;
      const waiting = pages.filter(p => p.author === "user" && !p.replied && !p.error).length;
      return failed ? `${failed} 篇没回成，点开重试` : waiting ? `${waiting} 本在 TA 那里` : "";
    }
    if (target === "capsule") {
      const due = loadCapsules().filter(c => !c.reply && c.openAt <= Date.now()).length;
      return due ? `${due} 个到期了，可以拆` : "";
    }
    if (target === "wishlist") {
      const open = loadWishes().filter(w => !w.removed && !w.doneAt && ids.has(w.characterId)).length;
      return open ? `${open} 件还没做` : "";
    }
    return "";
  };

  if (view === "letters") {
    return <LettersApp onBack={() => setView("home")} />;
  }

  if (view === "exchange") {
    return <ExchangeDiaryApp onBack={() => setView("home")} />;
  }

  if (view === "wishlist") {
    return <WishlistApp onBack={() => setView("home")} onNotice={onNotice} />;
  }

  if (view === "capsule") {
    return <TimeCapsuleApp onBack={() => setView("home")} onNotice={onNotice} />;
  }

  if (view === "booth") {
    return <PhotoBoothApp onBack={() => setView("home")} />;
  }

  if (view === "report") {
    return <KeepsakeApp onBack={() => setView("home")} />;
  }

  if (view === "holiday") {
    return <HolidayCardApp onBack={() => setView("home")} />;
  }

  if (view === "entries") {
    return <DiaryEntriesApp onBack={() => setView("home")} onNotice={onNotice} />;
  }

  return (
    <section className="diary-app">
      <header className="diary-app-header">
        <button type="button" className="diary-icon-btn" onClick={onClose} aria-label="返回桌面">
          <ChevronLeft size={20} />
        </button>
        <div>
          <h1>手记</h1>
          <p>记录角色留下的话</p>
        </div>
        <span className="diary-header-spacer" />
      </header>

      <main className="diary-home diary-index">
        <button type="button" className="diary-cover" onClick={() => setView("entries")}>
          <span className="diary-cover-date">
            <strong>{now.getDate()}</strong>
            <span>{now.toLocaleDateString("zh-CN", { month: "long" })}<br />{now.toLocaleDateString("zh-CN", { weekday: "long" })}</span>
          </span>
          <span className="diary-cover-title">
            <BookOpenText size={22} strokeWidth={1.4} />
            <span><b>日记</b><small>角色写下的纸页和片段</small></span>
          </span>
        </button>

        <nav className="diary-toc">
          {ENTRIES.map(({ view: target, label, hint, Icon }) => (
            <button type="button" key={target} onClick={() => setView(target)}>
              <Icon size={20} strokeWidth={1.4} />
              <span><b>{label}</b><small>{status(target) || hint}</small></span>
              <ChevronRight size={16} strokeWidth={1.4} />
            </button>
          ))}
        </nav>

        <label className="diary-switch">
          <span><b>吵架与和好</b><small>角色会闹别扭；关闭即和好</small></span>
          <input type="checkbox" role="switch" checked={sulkOn} onChange={e => { setSulkEnabled(e.target.checked); setSulkOn(e.target.checked); }} />
        </label>
        <MoodPanel key={String(sulkOn)} />
      </main>
    </section>
  );
}
