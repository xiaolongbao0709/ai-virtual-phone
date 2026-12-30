"use client";

import { useState } from "react";
import { Desk, Who, useCharacter } from "./desk";
import { loadCharacters } from "@/lib/character-storage";
import { remember } from "@/lib/keepsake-items";
import { buildReport } from "@/lib/keepsakes";

export function KeepsakeApp({ onBack }: { onBack: () => void }) {
  const [id, setId] = useCharacter();
  const [saved, setSaved] = useState("");
  const character = loadCharacters().find(c => c.id === id);
  const year = new Date().getFullYear();
  const r = character ? buildReport(id, year) : null;
  const peak = Math.max(1, ...(r?.months ?? []));

  const keep = async () => {
    if (!r || !character) return;
    await remember(id, `report_${year}`, [`${year} 年聊天 ${r.days} 天、${r.total} 条`, `常说：${r.words.map(([w]) => w).join("、")}`, ...r.moments].join("；"));
    setSaved(id);
  };

  return (
    <Desk title="关系年报" hint="这一年聊过、听过的" onBack={onBack}>
      <Who value={id} onChange={setId} />
      {!r?.total ? <div className="env-card"><p>今年还没有和这个角色的聊天记录。</p></div> : <>
        <div className="env-card env-stats"><span><b>{r.days}</b>聊天天数</span><span><b>{r.total}</b>条消息</span><span><b>{r.songs.length}</b>首歌</span></div>
        <div className="env-card">
          <p><b>{year} 的十二个月</b></p>
          <div style={{ display: "flex", alignItems: "flex-end", gap: 4, height: 110 }}>
            {r.months.map((n, i) => <div key={i} title={`${i + 1} 月 ${n} 条`} style={{ flex: 1, textAlign: "center" }}>
              <div style={{ height: Math.round(n / peak * 90), background: n === peak ? "#9e2b2f" : "#b7a98f" }} />
              <small>{i + 1}</small>
            </div>)}
          </div>
        </div>
        {r.words.length > 0 && <div className="env-card">
          <p><b>常说的词</b></p>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: 12 }}>
            {r.words.map(([w, n]) => <span key={w} style={{ fontSize: 13 + Math.round(n / r.words[0][1] * 17) }}>{w}<small> {n}</small></span>)}
          </div>
        </div>}
        {r.songs.length > 0 && <div className="env-card">
          <p><b>一起听过的歌</b></p>
          {r.songs.map(([s, n], i) => <p key={s}>{i + 1}. {s}<small>（{n} 次）</small></p>)}
        </div>}
        {r.moments.length > 0 && <div className="env-card">
          <p><b>重要时刻</b></p>
          {r.moments.map(m => <p key={m} style={{ borderLeft: "2px solid #9e2b2f", paddingLeft: 10 }}>{m}</p>)}
        </div>}
        <button type="button" className="env-btn" disabled={saved === id} onClick={() => { void keep(); }}>{saved === id ? "已记入记忆" : "让 TA 记住这一年"}</button>
      </>}
    </Desk>
  );
}
