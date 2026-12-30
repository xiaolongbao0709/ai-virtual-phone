"use client";
import { useEffect, useState } from "react";
import { ItemActions } from "./item-actions";
import { Chips, Desk, Who, useCharacter, useDraft } from "./desk";
import { loadCharacters } from "@/lib/character-storage";
import { isReplying, loadPages, paragraphs, replyDue, replyTo, writePage } from "@/lib/exchange-diary";

const WEATHER = ["晴", "阴", "雨", "雪", "风"] as const;
const MOODS = ["开心", "平静", "想你", "累了", "委屈"] as const;
const TOPICS = ["今天最想分享的一件小事", "最近反复在听的一首歌", "如果明天放假，想怎么过", "有一句话一直没好意思说", "今天吃到了什么好吃的"];

export function ExchangeDiaryApp({ onBack }: { onBack: () => void }) {
  const chars = loadCharacters();
  const [charId, setCharId] = useCharacter();
  const [draft, setDraft] = useDraft("exchange-draft-v1", charId);
  const [weather, setWeather] = useState<(typeof WEATHER)[number]>("晴");
  const [mood, setMood] = useState<(typeof MOODS)[number]>("平静");
  const [topic, setTopic] = useState("");
  const [, setTick] = useState(0);
  const refresh = () => setTick(t => t + 1);
  useEffect(() => {
    replyDue();
    const timer = window.setInterval(refresh, 3000);
    return () => window.clearInterval(timer);
  }, []);
  const pages = loadPages().filter(p => p.characterId === charId);
  const waiting = pages.find(p => p.author === "user" && !p.replied);
  const name = chars.find(c => c.id === charId)?.name ?? "TA";

  return (
    <Desk title="交换日记" hint="一人一篇，轮流写" onBack={onBack}>
      <Who value={charId} onChange={setCharId} />
      {waiting ? (
        <div className="env-card">
          <p>{isReplying(waiting.id) ? `${name}正在写…` : waiting.error ?? `本子在${name}那里，晚点再来看。`}</p>
          <button type="button" className="env-btn" disabled={isReplying(waiting.id)} onClick={() => { void replyTo(waiting.id); refresh(); }}>{waiting.error ? "重试" : "催一下"}</button>
        </div>
      ) : (
        <div className="env-desk">
          <Chips label="天气" options={WEATHER} value={[weather]} onPick={setWeather} />
          <Chips label="心情" options={MOODS} value={[mood]} onPick={setMood} />
          <textarea rows={8} aria-label="日记内容" value={draft} onChange={e => setDraft(e.target.value)} placeholder={topic || "今天想写点什么…换行分段"} />
          <button type="button" className="env-btn is-quiet" onClick={() => setTopic(TOPICS[(TOPICS.indexOf(topic) + 1) % TOPICS.length])}>没灵感，给个题目</button>
          <button type="button" className="env-btn" disabled={!charId || !draft.trim()}
            onClick={() => { writePage(charId, draft.trim(), `${weather}，${mood}`); setDraft(""); refresh(); }}>写好了，交给TA</button>
        </div>
      )}
      {[...pages].reverse().map(p => (
        <div key={p.id} className="env-card">
          <small>{p.author === "user" ? "我" : name}，{new Date(p.createdAt).toLocaleString("zh-CN")}{p.mood && `，${p.mood}`}</small>
          {paragraphs(p.text).map((text, i) => (
            <div key={i}>
              <p>{text}</p>
              {p.notes?.[i] && <p className="env-note-red">{name}批：{p.notes[i]}</p>}
            </div>
          ))}
          <ItemActions kind="diary" characterId={charId} id={p.id} onChange={refresh} />
        </div>
      ))}
    </Desk>
  );
}
