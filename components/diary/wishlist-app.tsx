"use client";
import { useEffect, useState } from "react";
import { ItemActions } from "./item-actions";
import { ReminderControls } from "./promise-ask";
import { Chips, Desk, Who, useCharacter } from "./desk";
import { addWish, completeWish, loadWishes, scanWishes } from "@/lib/wishlist";

const FILTERS = ["全部", "还没做", "做到了"] as const;

export function WishlistApp({ onBack, onNotice }: { onBack: () => void; onNotice?: (m: string) => void }) {
  const [charId, setCharId] = useCharacter();
  const [text, setText] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("全部");
  const [busy, setBusy] = useState("");
  const [timing, setTiming] = useState("");
  const [, setTick] = useState(0);
  const refresh = () => setTick(t => t + 1);
  useEffect(() => { scanWishes(); refresh(); }, []);

  const complete = async (id: string) => {
    setBusy(id);
    try { await completeWish(id); }
    catch (e) { onNotice?.(e instanceof Error ? e.message : "生成失败"); }
    finally { setBusy(""); refresh(); }
  };
  const all = loadWishes().filter(w => !w.removed && w.characterId === charId).sort((a, b) => Number(Boolean(a.doneAt)) - Number(Boolean(b.doneAt)) || b.createdAt.localeCompare(a.createdAt));
  const list = all.filter(w => filter === "全部" || (filter === "做到了") === Boolean(w.doneAt));

  return (
    <Desk title="愿望清单" hint="聊天里说过的“下次”" onBack={onBack}>
      <Who value={charId} onChange={setCharId} />
      <div className="env-desk">
        <input aria-label="新愿望" value={text} onChange={e => setText(e.target.value)} placeholder="想和TA一起做的事" />
        <button type="button" className="env-btn" disabled={!charId || !text.trim()} onClick={() => { addWish(charId, text.trim()); setText(""); setFilter("全部"); refresh(); }}>记下来</button>
      </div>
      <Chips label="筛选" options={FILTERS} value={[filter]} onPick={setFilter} />
      {all.length > 0 && <div className="env-card">
        <p><b>盖章册</b> <small>做到了 {all.filter(w => w.doneAt).length} / {all.length} 件</small></p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {[...all].sort((a, b) => (a.doneAt ?? Infinity) - (b.doneAt ?? Infinity)).map(w => (
            <span key={w.id} title={w.text} style={{ display: "grid", placeItems: "center", width: 40, height: 40, borderRadius: "50%", fontSize: 11, transform: w.doneAt ? "rotate(-12deg)" : undefined, border: w.doneAt ? "2px solid #9e2b2f" : "2px dashed #cfc3ae", color: w.doneAt ? "#9e2b2f" : "#a99d8c" }}>
              {w.doneAt ? new Date(w.doneAt).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" }) : "待"}
            </span>
          ))}
        </div>
      </div>}
      {!list.length && <div className="env-card"><p>这里还空着。写一条，或在聊天里说“下次想去海边”。</p></div>}
      {list.map(w => (
        <div key={w.id} className="env-card">
          {w.doneAt && <span className="env-done">做到了</span>}
          <p><b>{w.text}</b></p>
          <small>{new Date(w.createdAt).toLocaleDateString("zh-CN")}{w.when && ` · 约在 ${new Date(w.when).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}`}{w.wakeId && !w.doneAt && " · 已设提醒"}</small>
          {!w.wakeId && !w.doneAt && ((w.when && w.when > Date.now()) || timing === w.id
            ? <ReminderControls wish={w} onDone={m => { setTiming(""); onNotice?.(m); refresh(); }} />
            : <p><button type="button" className="env-btn is-quiet" onClick={() => setTiming(w.id)}>定个时间提醒我</button></p>)}
          {w.scene ? <details><summary>看那天的故事</summary><p>{w.scene}</p></details>
            : <p><button type="button" className="env-btn is-quiet" disabled={Boolean(busy)} onClick={() => complete(w.id)}>{busy === w.id ? "正在写剧情…" : w.doneAt ? "重新生成剧情" : "完成，盖章"}</button></p>}
          <ItemActions kind="wish" characterId={w.characterId} id={w.id} onChange={refresh} />
        </div>
      ))}
    </Desk>
  );
}
