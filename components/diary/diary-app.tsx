"use client";

import { loadSulk, setSulkEnabled } from "@/lib/sulk";
import { ExchangeDiaryApp } from "./exchange-diary-app";
import { WishlistApp } from "./wishlist-app";
import { TimeCapsuleApp } from "./time-capsule-app";
import { useState } from "react";
import { HolidayCardApp } from "@/components/holiday-cards";
import { KeepsakeApp } from "./keepsake-apps";
import { BookOpenText, ChevronLeft, StickyNote } from "lucide-react";

import { DiaryEntriesApp } from "./diary-entries-app";
import { NoteWallApp } from "./note-wall-app";

type DiaryAppProps = {
  onClose: () => void;
  onNotice?: (message: string) => void;
};

type DiaryView = "exchange" | "wishlist" | "capsule" | "booth" | "report" | "holiday" | "home" | "entries" | "notewall";

const NOTE_WALL_UI_ENABLED = false;

export function DiaryApp({ onClose, onNotice }: DiaryAppProps) {
  const [view, setView] = useState<DiaryView>("home");
  const [sulkOn, setSulkOn] = useState(() => loadSulk().enabled);
  const todayLabel = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "2-digit",
  }).format(new Date()).toUpperCase();

  if (NOTE_WALL_UI_ENABLED && view === "notewall") {
    return <NoteWallApp onBack={() => setView("home")} onNotice={onNotice} />;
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

  if (view === "booth" || view === "report") {
    return <KeepsakeApp mode={view} onBack={() => setView("home")} />;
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

      <main className="diary-home">
        <button type="button" className="diary-feature-card diary-feature-card-entry" onClick={() => setView("entries")}>
          <span className="diary-feature-punches diary-feature-punches-left" aria-hidden="true" />
          <span className="diary-feature-punches diary-feature-punches-right" aria-hidden="true" />
          <span className="diary-feature-card-head">
            <span className="diary-feature-label">DIARY</span>
            <span className="diary-feature-number">{todayLabel}</span>
          </span>
          <span className="diary-feature-main">
            <span className="diary-feature-icon">
              <BookOpenText size={20} strokeWidth={1.55} />
            </span>
            <span>
              <strong>日记</strong>
              <em>角色写下的纸页和片段</em>
            </span>
          </span>
          <span className="diary-feature-bottom" aria-hidden="true">
            <span className="diary-feature-barcode" />
            <span className="diary-feature-weather">SUNNY 24C / HUM 62%</span>
          </span>
        </button>

        {NOTE_WALL_UI_ENABLED ? (
          <button type="button" className="diary-feature-card diary-feature-card-primary" onClick={() => setView("notewall")}>
            <span className="diary-feature-punches diary-feature-punches-left" aria-hidden="true" />
            <span className="diary-feature-punches diary-feature-punches-right" aria-hidden="true" />
            <span className="diary-feature-card-head">
              <span className="diary-feature-label">NOTES</span>
              <span className="diary-feature-number">{todayLabel}</span>
            </span>
            <span className="diary-feature-main">
              <span className="diary-feature-icon">
                <StickyNote size={20} strokeWidth={1.55} />
              </span>
              <span>
                <strong>便签墙</strong>
                <em>公开贴上的心情和留言</em>
              </span>
            </span>
            <span className="diary-feature-bottom" aria-hidden="true">
              <span className="diary-feature-barcode" />
              <span className="diary-feature-weather">CLOUDY 22C / HUM 68%</span>
            </span>
          </button>
        ) : null}
        <button type="button" style={{ padding: 16 }} onClick={() => setView("capsule")}>时间胶囊 →</button>
        <button type="button" style={{ padding: 16 }} onClick={() => setView("wishlist")}>愿望清单 →</button>
        <button type="button" style={{ padding: 16 }} onClick={() => setView("exchange")}>交换日记 →</button>
        <button type="button" style={{ padding: 16 }} onClick={() => setView("booth")}>合照机 →</button>
        <button type="button" style={{ padding: 16 }} onClick={() => setView("report")}>关系年报 →</button>
        <button type="button" style={{ padding: 16 }} onClick={() => setView("holiday")}>节日卡片 →</button>
        <label style={{ padding: 16, display: "block" }}>
          <input type="checkbox" checked={sulkOn} onChange={e => { setSulkEnabled(e.target.checked); setSulkOn(e.target.checked); }} />
          {" "}吵架与和好（角色会闹别扭；关闭即和好）
        </label>
      </main>
    </section>
  );
}
