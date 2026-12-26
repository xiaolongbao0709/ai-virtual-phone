"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ChevronLeft } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import { generateCustomAppText, sendCustomAppCard } from "@/lib/custom-app-host-api";
import { readCustomAppCollection, writeCustomAppCollection } from "@/lib/custom-app-storage";
import type { InstalledCustomApp } from "@/lib/custom-app-types";
import { hydrateKvDb } from "@/lib/kv-db";
import { resolveAuxiliaryApiConfig } from "@/lib/settings-storage";
import { generateEmbedding } from "@/lib/memory-embedding";
import { saveMemoryEntry } from "@/lib/memory-storage";
import { ensureSettingsStorageHydrated } from "@/lib/settings-storage";

// 沿用旧的数据位置，已经呈递过的正本原样保留
const STORE_ID = "sole.petition";
const COLLECTION = "petitions";
// 生成和发卡片复用宿主的公共接口（记忆、预设、API 绑定），这里只提供应用身份
const HOST = { id: STORE_ID, name: "恋爱呈批单", permissions: [], manifest: {}, assets: {} } as unknown as InstalledCustomApp;

const WRITE_PROMPT = `请现在向用户正式呈递一生仅一次的《恋爱申请报告单》。若角色未成年，只输出 {"void":true}。文风：公文般郑重克制，字缝里藏着暧昧；必须引用你们真实的经历与记忆，不编造；不油腻，不胁迫。只输出 JSON：{"title":"呈请事由，16字内","body":"陈情正文，150字左右","evidence":["心动佐证1","佐证2","佐证3"],"pledge":["承诺1","承诺2","承诺3"],"secret":"本不该写进公文的一句私心"}`;

type Verdict = "准予" | "暂缓" | "驳回";
type Petition = {
  id: string; characterId: string; no: string; date: string; sealed: boolean;
  title: string; body: string; evidence?: string[]; pledge?: string[]; secret?: string;
  verdict?: Verdict | null; note?: string | null; sign?: string | null; reply?: string | null;
  approvedAt?: number | null;
  duty?: Record<string, { date: string; text: string }>;
  history?: unknown[];
  memorized?: string; // 上次写进记忆库的内容，没变化就不重写
};

// 放在组件外：生成途中退出再进来，也不会给同一角色呈递第二份
const running = new Set<string>();

const load = () => readCustomAppCollection(STORE_ID, COLLECTION) as unknown as Petition[];
const write = (rows: Petition[]) => writeCustomAppCollection(STORE_ID, COLLECTION, rows as unknown as Record<string, unknown>[]);
const store = (rows: Petition[]) => { write(rows); memorize(); };
const patchRec = (id: string, patch: Partial<Petition>) => store(load().map(r => r.id === id ? { ...r, ...patch } : r));
const ymd = (t: number) => {
  const d = new Date(t);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, "0")).join("-");
};
const days = (at: number) => Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5) + 1;
const today = () => new Date().toLocaleDateString("zh-CN");

// 私心附页不写入：用户可能还没有点开看
function memoryText(r: Petition, name: string) {
  const past = (r.history ?? []) as { verdict?: string }[];
  return [
    `【恋爱呈批单 ${r.no}】${r.date}，${name}向用户呈递了一生仅一次的恋爱申请「${r.title}」。`,
    `陈情：${r.body}`,
    r.evidence?.length ? `心动佐证：${r.evidence.join("；")}` : "",
    r.pledge?.length ? `${name}的承诺：${r.pledge.join("；")}` : "",
    past.length ? `此前批复：${past.map(x => x.verdict).join("、")}。` : "",
    r.verdict ? `用户批复：${r.verdict}。${r.note ? `批语：${r.note}` : ""}` : "用户尚未批复。",
    r.reply ? `${name}回函：${r.reply}` : "",
    r.approvedAt ? `在一起的日子从 ${ymd(r.approvedAt)} 起。` : "",
    ...Object.entries(r.duty ?? {}).map(([i, d]) => `${d.date} 抽查承诺「${r.pledge?.[Number(i)]}」，${name}汇报：${d.text}`),
  ].filter(Boolean).join("\n");
}

// 排队执行，避免较慢的旧写入盖掉新内容
let memoryQueue: Promise<void> = Promise.resolve();
function memorize() {
  memoryQueue = memoryQueue.then(async () => {
    for (const r of load()) {
      if (r.sealed) continue; // 拆封前用户还没看过
      const name = loadCharacters().find(c => c.id === r.characterId)?.name;
      if (!name) continue;
      const content = memoryText(r, name);
      if (content === r.memorized) continue;
      const api = resolveAuxiliaryApiConfig("embeddingApiConfigId");
      const embedding = api ? await generateEmbedding(content, api).catch(() => null) : null;
      const now = new Date().toISOString();
      await saveMemoryEntry({
        id: `petition_${r.id}`, characterId: r.characterId, sourceApp: "chat", type: "long_term",
        content, embedding: embedding ?? undefined, importance: 0.9, createdAt: now, updatedAt: now,
        metadata: { origin: "petition", appName: HOST.name },
      });
      write(load().map(x => x.id === r.id ? { ...x, memorized: content } : x));
    }
  }).catch(e => console.warn("[petition] 写入记忆库失败", e));
}

async function ask(characterId: string, tag: string, instruction: string) {
  const res = await generateCustomAppText(HOST, { characterId, appTags: ["petition", tag], instruction });
  const text = res.text.trim();
  if (!text) throw new Error("没有收到内容");
  return text;
}

type Character = ReturnType<typeof loadCharacters>[number];

function Face({ c }: { c: Character }) {
  return c.avatar && c.avatar !== "none"
    ? <img className="petition-face" src={c.avatar} alt="" />
    : <span className="petition-face">{c.name.slice(0, 1) || "?"}</span>;
}

export function PetitionApp({ onClose }: { onClose: () => void }) {
  const [ready, setReady] = useState(false);
  const [charId, setCharId] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [, setTick] = useState(0);
  const scroller = useRef<HTMLElement>(null);
  const refresh = () => setTick(t => t + 1);

  useEffect(() => {
    Promise.all([hydrateKvDb(), ensureSettingsStorageHydrated()])
      .then(() => { setReady(true); memorize(); }, () => setMsg("档案读取失败，请关闭后重新打开。"));
  }, []);
  useEffect(() => { scroller.current?.scrollTo(0, 0); }, [charId]);

  const characters = ready ? loadCharacters() : [];
  const records = ready ? load() : [];
  const c = characters.find(x => x.id === charId);
  const r = c && records.find(x => x.characterId === c.id);
  const go = (id: string | null) => { setMsg(""); setCharId(id); };

  async function run(key: string, wait: string, fail: string, job: () => Promise<void>) {
    if (running.has(key)) return setMsg("还在处理中，请稍候。");
    running.add(key);
    setMsg(wait);
    try { await job(); setMsg(""); }
    catch (e) { setMsg(`${fail}${e instanceof Error ? `（${e.message}）` : ""}`); }
    finally { running.delete(key); refresh(); }
  }

  const submit = (who: Character) => run(who.id, "正在落笔，请稍候", "呈递未成，没有占用正本名额。请再试一次。", async () => {
    const text = await ask(who.id, "write", WRITE_PROMPT);
    const d = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] ?? "null");
    if (d?.void) throw new Error("该角色不适用恋爱呈批");
    if (!d?.body) throw new Error("内容不完整");
    if (load().some(x => x.characterId === who.id)) return;
    const id = `${Date.now().toString(36)}`;
    store([{ ...d, id, characterId: who.id, no: `SP-${id.toUpperCase()}`, date: today(), sealed: true }, ...load()]);
  });

  const reply = (who: Character, id: string) => run(who.id, "等待回函", "回函未送达，可稍后再试。", async () => {
    const x = load().find(p => p.id === id);
    if (!x) return;
    const text = await ask(who.id, "verdict", `用户刚刚批复了你的恋爱申请「${x.title}」，结果：${x.verdict}。批语：${x.note || "无"}。以角色身份回应，60字内，克制而真实；被暂缓或驳回时尊重对方决定，不纠缠。只输出回应正文。`);
    patchRec(id, { reply: text });
  });

  return (
    <section className="petition">
      <header className="petition-bar">
        <button type="button" onClick={() => c ? go(null) : onClose()} aria-label={c ? "返回档案室" : "返回桌面"}><ChevronLeft size={20} /></button>
        <span>{!c ? "呈批档案室" : r?.sealed ? "仅限本人拆阅" : r?.no}</span>
      </header>
      <main ref={scroller}>
        {!ready ? null : !c ? <>
          <h1>恋爱<span>呈批单</span></h1>
          <p className="petition-lead">每一位角色，一生只能向你递交一份正本。不可重写，不可撤回，不可替代。</p>
          {characters.length === 0 && <p>还没有角色。请先在小手机里创建一位。</p>}
          {characters.map(x => {
            const p = records.find(y => y.characterId === x.id);
            const status = !p ? "尚未呈递" : p.verdict === "准予" && p.approvedAt ? `生效第 ${days(p.approvedAt)} 天` : p.verdict || "正本待批";
            return <button type="button" key={x.id} className="petition-person" onClick={() => go(x.id)}><Face c={x} /><span><b>{x.name}</b><small>{status}</small></span></button>;
          })}
        </> : !r ? <>
          <h1>静候<span>落笔</span></h1>
          <p className="petition-lead">请 {c.name} 呈递之后，正本即刻封存，此生不再有第二份。</p>
          <Face c={c} />
          <div className="petition-row"><button type="button" className="petition-btn" onClick={() => submit(c)}>准予呈递</button></div>
        </> : r.sealed ? <>
          <h1>亲启<span>正本</span></h1>
          <p className="petition-lead">来自 {c.name}<br />{r.no}</p>
          <Seal onOpen={() => { patchRec(r.id, { sealed: false }); refresh(); }} />
        </> : <Document key={r.id} c={c} r={r} refresh={refresh} say={setMsg} run={run} reply={() => reply(c, r.id)} />}
        <p className="petition-msg" aria-live="polite">{msg}</p>
      </main>
    </section>
  );
}

function Seal({ onOpen }: { onOpen: () => void }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!on) return;
    const t = window.setTimeout(onOpen, 1600);
    return () => window.clearTimeout(t);
  }, [on]); // eslint-disable-line react-hooks/exhaustive-deps
  const stop = () => setOn(false);
  return (
    <button type="button" className={`petition-hold${on ? " on" : ""}`}
      onPointerDown={() => setOn(true)} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      onKeyDown={e => { if ((e.key === "Enter" || e.key === " ") && !e.repeat) setOn(true); }} onKeyUp={stop}
      onContextMenu={e => e.preventDefault()}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <circle className="ring" cx="12" cy="12" r="10" transform="rotate(-90 12 12)" />
        <path d="M12 16s-5-3-5-6.2C7 7 10.6 6.6 12 9c1.4-2.4 5-2 5 .8C17 13 12 16 12 16z" />
      </svg>
      <br />长按启封
    </button>
  );
}

function Document({ c, r, refresh, say, run, reply }: {
  c: Character; r: Petition; refresh: () => void; say: (m: string) => void; reply: () => void;
  run: (key: string, wait: string, fail: string, job: () => Promise<void>) => void;
}) {
  const [shown, setShown] = useState(false);
  const [note, setNote] = useState("");
  const [since, setSince] = useState(r.approvedAt ? ymd(r.approvedAt) : "");
  const [sent, setSent] = useState(false);
  const pad = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const signed = useRef(false);

  const point = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    return [(e.clientX - b.left) * 500 / b.width, (e.clientY - b.top) * 240 / b.height] as const;
  };
  const clear = () => { pad.current?.getContext("2d")?.clearRect(0, 0, 500, 240); signed.current = false; };

  function decide(verdict: Verdict) {
    if (!signed.current || !pad.current) return say("请先签名，批复才生效。");
    patchRec(r.id, { verdict, note: note.trim(), sign: pad.current.toDataURL(), approvedAt: verdict === "准予" ? Date.now() : null });
    refresh();
    reply();
  }

  function saveSince() {
    if (!since || since > ymd(Date.now())) return say("请选择今天或更早的日期。");
    patchRec(r.id, { approvedAt: new Date(`${since}T00:00:00`).getTime() });
    refresh();
    say("日期已更新");
  }

  const check = (i: number) => run(c.id, "正在核查", "核查未完成，请稍后再试。", async () => {
    const text = await ask(c.id, "duty", `用户正在抽查你呈批单里的承诺「${r.pledge?.[i]}」。请以角色身份用60字内汇报近来如何履行。只引用真实发生过的事；若还没有机会履行，如实说明并说出打算。只输出汇报正文。`);
    const latest = load().find(x => x.id === r.id);
    patchRec(r.id, { duty: { ...latest?.duty, [i]: { date: today(), text } } });
  });

  function reconsider() {
    patchRec(r.id, {
      history: [...(r.history ?? []), { verdict: r.verdict, note: r.note, reply: r.reply }],
      verdict: null, note: null, sign: null, reply: null,
    });
    refresh();
  }

  function sendToChat() {
    const t = `恋爱呈批单 ${r.no}「${r.title}」批复：${r.verdict}。${r.note ? `批语：${r.note}。` : ""}${c.name}回函：${r.reply}`;
    try {
      sendCustomAppCard(HOST, { characterId: c.id, role: "user", summary: t, historyText: `[${t}]`, historyRole: "user",
        card: { appLabel: "恋爱呈批单", title: r.title, status: r.verdict, body: r.reply, accentColor: "#171819" } });
      setSent(true);
      say("已存入聊天");
    } catch { say("存入失败，请重试。"); }
  }

  const list = (items?: string[]) => items?.map((x, i) => <p key={i} className="petition-item">{x}</p>);

  return <>
    <article className="petition-sheet">
      <div className="petition-person"><Face c={c} /><span><b>{c.name}</b><small>呈报人<br />{r.date}</small></span></div>
      <h2>{r.title}</h2>
      <p className="petition-body">{r.body}</p>
      <h3>心动佐证</h3>{list(r.evidence)}
      <h3>郑重承诺</h3>{list(r.pledge)}
      <h3>私心附页</h3>
      <button type="button" className={`petition-secret${shown ? " open" : ""}`} onClick={() => setShown(true)}>{r.secret}</button>
      {!shown && <small className="petition-hint">轻触显影</small>}
    </article>
    {r.verdict ? <>
      <div className="petition-stamp">{r.verdict}</div>
      {r.sign && <img className="petition-sign" src={r.sign} alt="你的签名" />}
      <p className="petition-body">{r.note}</p>
      <h3>回函</h3>
      <p className="petition-item">{r.reply || "尚未收到回函"}</p>
      <div className="petition-row">
        {r.reply
          ? <button type="button" className="petition-btn" disabled={sent} onClick={sendToChat}>存入聊天</button>
          : <button type="button" className="petition-btn" onClick={reply}>听 TA 回应</button>}
      </div>
      {r.verdict === "暂缓" && <>
        <h3>复议</h3><p className="petition-item">暂缓不是终局。想清楚了，可以重新批复这份正本。</p>
        <div className="petition-row"><button type="button" className="petition-btn ghost" onClick={reconsider}>重新批复</button></div>
      </>}
      {r.verdict === "准予" && <>
        {r.approvedAt && <h2>生效第 {days(r.approvedAt)} 天</h2>}
        <h3>在一起的日子</h3><p className="petition-item">早就在一起了，就填最初的那一天。</p>
        <input type="date" aria-label="在一起的日子" max={ymd(Date.now())} value={since} onChange={e => setSince(e.target.value)} />
        <div className="petition-row"><button type="button" className="petition-btn ghost" onClick={saveSince}>保存日期</button></div>
        <h3>履约核查</h3><p className="petition-item">抽查一项承诺，每项每日限一次。</p>
        {r.pledge?.map((x, i) => {
          const d = r.duty?.[i];
          return <div key={i} className="petition-item">
            <p>{x}</p>
            {d && <small>{d.date}　{d.text}</small>}
            {d?.date !== today() && <button type="button" className="petition-btn ghost" onClick={() => check(i)}>核查</button>}
          </div>;
        })}
      </>}
    </> : <>
      <textarea rows={3} value={note} onChange={e => setNote(e.target.value)} placeholder="写下批语（可不填）" aria-label="批语" />
      <h3>请在此签名</h3>
      <canvas ref={pad} width={500} height={240} aria-label="签名区"
        onPointerDown={e => { drawing.current = true; e.currentTarget.setPointerCapture(e.pointerId); const g = e.currentTarget.getContext("2d")!; g.lineWidth = 3; g.lineCap = "round"; g.beginPath(); g.moveTo(...point(e)); }}
        onPointerMove={e => { if (!drawing.current) return; const g = e.currentTarget.getContext("2d")!; g.lineTo(...point(e)); g.stroke(); signed.current = true; }}
        onPointerUp={() => { drawing.current = false; }} onPointerCancel={() => { drawing.current = false; }} />
      <div className="petition-row"><button type="button" className="petition-btn ghost" onClick={clear}>重签</button></div>
      <div className="petition-row">
        {(["驳回", "暂缓", "准予"] as const).map(v => <button type="button" key={v} className={`petition-btn${v === "准予" ? "" : " ghost"}`} onClick={() => decide(v)}>{v}</button>)}
      </div>
    </>}
  </>;
}
