"use client";

import { useRef, useState } from "react";
import { COMBOS, PRESETS, REGEXES, STYLES, TROPES } from "@/lib/fengyue-data";
import { loadApiConfigs, loadBindingConfig, loadPresets, loadRegexes } from "@/lib/settings-storage";
import { loadCharacters } from "@/lib/character-storage";
import { simpleLLMCallPreferStream } from "@/lib/simple-llm-stream";
import { applyAllOutputRegex } from "@/lib/llm-prompt-assembler";
import { kvGet, kvSet } from "@/lib/kv-db";

const KEY = "ai_phone_fengyue_v1";
type Work = { id: string; title: string; text: string };
const loadWorks = (): Work[] => { try { return JSON.parse(kvGet(KEY) || "[]"); } catch { return []; } };
const INK = "#27333a", PAPER = "#e9eee9", SEAL = "#a8323e";

export function FengyueApp({ onClose }: { onClose: () => void }) {
  const [apis] = useState(loadApiConfigs);
  const [chars] = useState(loadCharacters);
  const [userPresets] = useState(loadPresets);
  const [userRegexes] = useState(loadRegexes);
  const [apiId, setApiId] = useState(() => loadBindingConfig().globalDefaults.apiConfigId || apis[0]?.id || "");
  const [presetId, setPresetId] = useState("");
  const [picked, setPicked] = useState<string[]>(["s:清冷克制", "p:防OOC", "p:去AI腔", "r:压缩多余空行"]);
  const [query, setQuery] = useState("");
  const [cp, setCp] = useState("");
  const [extra, setExtra] = useState("");
  const [words, setWords] = useState(1500);
  const [pov, setPov] = useState("第三人称");
  const [tab, setTab] = useState<"写" | "读" | "藏">("写");
  const [works, setWorks] = useState(loadWorks);
  const [current, setCurrent] = useState<Work | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const abort = useRef<AbortController | null>(null);

  const has = (k: string) => picked.includes(k);
  const toggle = (k: string) => setPicked(p => p.includes(k) ? p.filter(x => x !== k) : [...p, k]);
  const chip = (k: string, label: string) => label.includes(query.trim()) && (
    <button key={k} type="button" aria-pressed={has(k)} onClick={() => toggle(k)}
      style={{ padding: "5px 10px", fontSize: 13, border: `1px solid ${has(k) ? SEAL : "#27333a40"}`, background: has(k) ? SEAL : "transparent", color: has(k) ? "#fff" : INK, borderRadius: 2 }}>
      {label}
    </button>
  );
  const group = (title: string, children: React.ReactNode) => (
    <details open={!!query || title === "关系"} style={{ borderBottom: "1px solid #27333a22", padding: "10px 0" }}>
      <summary style={{ fontWeight: 600 }}>{title}</summary>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>{children}</div>
    </details>
  );
  const field = { width: "100%", padding: 8, background: "#fff", color: INK, border: "1px solid #27333a33", borderRadius: 2, fontSize: 14 };

  function randomize() {
    const one = (prefix: string, list: { name: string }[]) => prefix + list[Math.floor(Math.random() * list.length)].name;
    setPicked(p => [...p.filter(k => k[0] === "p" || k[0] === "r" || k[0] === "u"),
      ...Object.values(TROPES).sort(() => Math.random() - 0.5).slice(0, 3).map(l => one("t:", l)), one("s:", STYLES)]);
  }

  function saveWork(w: Work) {
    const next = [w, ...loadWorks().filter(x => x.id !== w.id)].slice(0, 100);
    kvSet(KEY, JSON.stringify(next));
    setWorks(next);
  }

  async function generate(previous?: Work) {
    const api = apis.find(a => a.id === apiId);
    if (!api) return setError("还没有可用的 API。请先到「设置」里添加。");
    if (!cp.trim() && !previous) return setError("先写下想看谁和谁的故事。");
    const chosen = (prefix: string, list: { name: string; text: string }[]) =>
      list.filter(i => has(prefix + i.name)).map(i => `- ${i.name}：${i.text}`).join("\n");
    // 用户导入的预设：只取启用的正文条目
    const preset = userPresets.find(p => p.id === presetId);
    const presetText = (preset?.prompts || [])
      .filter(p => !p.marker && p.content && (preset?.prompt_order?.find(o => o.identifier === p.identifier)?.enabled ?? p.enabled))
      .map(p => p.content).join("\n\n");
    const roster = chars.filter(c => has("c:" + c.id)).map(c => `【${c.name}】${c.persona.slice(0, 2000)}`).join("\n");
    const system = [
      "你是中文同人小说作者。先输出一行标题，空一行后输出正文，不要任何解释。恋爱与亲密描写只涉及成年角色。",
      presetText,
      chosen("t:", Object.values(TROPES).flat()) && "必须融合的梗：\n" + chosen("t:", Object.values(TROPES).flat()),
      chosen("s:", STYLES) && "文风：\n" + chosen("s:", STYLES),
      chosen("p:", PRESETS) && "写作守则：\n" + chosen("p:", PRESETS),
    ].filter(Boolean).join("\n\n");
    const user = [
      `CP / 主角：${cp}`, roster && "人物设定：\n" + roster, extra && "补充要求：" + extra,
      `视角：${pov}。篇幅约 ${words} 字。`,
      previous && `以下是已有内容，请紧接着续写，不要重复，也不要再写标题：\n${previous.text.slice(-6000)}`,
    ].filter(Boolean).join("\n\n");

    setBusy(true); setError("");
    abort.current = new AbortController();
    try {
      const res = await simpleLLMCallPreferStream(api, [{ role: "system", content: system }, { role: "user", content: user }],
        { max_tokens: Math.min(16000, words * 3 + 2000), signal: abort.current.signal, label: "纸上风月" });
      if (!res.content) throw new Error(res.error || "模型没有返回内容，请重试。");
      let text = res.content.trim();
      text = applyAllOutputRegex(text, userRegexes.filter(g => has("u:" + g.id)));
      for (const r of REGEXES) if (has("r:" + r.name)) text = text.replace(r.find, r.to);
      let work: Work;
      if (previous) work = { ...previous, text: previous.text + "\n\n" + text };
      else {
        const [head, ...body] = text.split("\n");
        work = { id: String(Date.now()), title: head.replace(/[#*《》　]/g, "").trim().slice(0, 40) || "无题", text: body.join("\n").replace(/^\n+/, "") };
      }
      saveWork(work); setCurrent(work); setTab("读");
      if (res.wasTruncated) setError("篇幅超出模型上限，结尾被截断了，可以点「续写」。");
    } catch (e) {
      if (!abort.current?.signal.aborted) setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }

  const bar = { border: 0, background: "transparent", color: INK, fontSize: 15, padding: 8 };
  const main = { padding: 12, border: 0, borderRadius: 2, background: SEAL, color: "#fff", fontSize: 16, flex: 1 };

  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 50, display: "flex", flexDirection: "column", background: PAPER, color: INK, fontFamily: '"Songti SC","Noto Serif SC",serif', paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}>
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 12px", borderBottom: `2px solid ${INK}` }}>
        <button type="button" style={bar} onClick={() => { abort.current?.abort(); onClose(); }}>返回</button>
        <strong style={{ fontSize: 20, letterSpacing: 6 }}>纸上风月</strong>
        <nav>{(["写", "读", "藏"] as const).map(t => <button key={t} type="button" style={{ ...bar, borderBottom: tab === t ? `2px solid ${SEAL}` : "2px solid transparent" }} onClick={() => setTab(t)}>{t}</button>)}</nav>
      </header>
      <main style={{ flex: 1, overflowY: "auto", padding: 14 }}>
        {tab === "写" && <>
          <input style={field} value={cp} onChange={e => setCp(e.target.value)} placeholder="写谁和谁？例：原创角色 沈砚 × 陆知微" />
          <input style={{ ...field, marginTop: 8 }} type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索梗、文风、预设" />
          <p style={{ fontSize: 13, margin: "8px 0" }}>已选 {picked.length} 项 <button type="button" style={{ ...bar, color: SEAL }} onClick={() => setPicked([])}>清空</button></p>
          {group("一键配方", Object.entries(COMBOS).map(([name, keys]) =>
            <button key={name} type="button" style={{ ...bar, fontSize: 13, border: "1px dashed #27333a66" }} onClick={() => setPicked(p => [...p.filter(k => k[0] === "r" || k[0] === "u" || k[0] === "c"), ...keys])}>{name}</button>))}
          {chars.length > 0 && group("角色库人设", chars.map(c => chip("c:" + c.id, c.name)))}
          {Object.entries(TROPES).map(([name, list]) => <div key={name}>{group(name, list.map(i => chip("t:" + i.name, i.name)))}</div>)}
          {group("文风", STYLES.map(i => chip("s:" + i.name, i.name)))}
          {group("预设", <>
            {PRESETS.map(i => chip("p:" + i.name, i.name))}
            <select style={field} value={presetId} onChange={e => setPresetId(e.target.value)}>
              <option value="">不叠加我导入的预设</option>
              {userPresets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </>)}
          {group("正则", <>
            {REGEXES.map(i => chip("r:" + i.name, i.name))}
            {userRegexes.map(g => chip("u:" + g.id, "我的：" + g.name))}
          </>)}
          <textarea style={{ ...field, marginTop: 12 }} rows={3} value={extra} onChange={e => setExtra(e.target.value)} placeholder="补充设定、想看的情节、雷点" />
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <select style={field} value={pov} onChange={e => setPov(e.target.value)}>{["第三人称", "第一人称", "第二人称"].map(x => <option key={x}>{x}</option>)}</select>
            <select style={field} value={words} onChange={e => setWords(Number(e.target.value))}>{[800, 1500, 3000, 5000].map(x => <option key={x} value={x}>约 {x} 字</option>)}</select>
          </div>
          <select style={{ ...field, marginTop: 8 }} value={apiId} onChange={e => setApiId(e.target.value)}>
            {apis.map(a => <option key={a.id} value={a.id}>{a.name || a.defaultModel}</option>)}
          </select>
        </>}
        {tab === "读" && (current ? <article style={{ maxWidth: 640, margin: "0 auto" }}>
          <h2 style={{ textAlign: "center", fontSize: 22, margin: "12px 0 20px" }}>{current.title}</h2>
          <div style={{ whiteSpace: "pre-wrap", lineHeight: 2, fontSize: 16, userSelect: "text" }}>{current.text}</div>
        </article> : <p>还没有打开的故事。到「写」里生成一篇，或从「藏」里挑一篇。</p>)}
        {tab === "藏" && (works.length ? works.map(w => <div key={w.id} style={{ display: "flex", borderBottom: "1px solid #27333a22" }}>
          <button type="button" style={{ ...bar, flex: 1, textAlign: "left" }} onClick={() => { setCurrent(w); setTab("读"); }}>{w.title}</button>
          <button type="button" style={{ ...bar, color: SEAL }} onClick={() => {
            if (!window.confirm(`删除《${w.title}》？`)) return;
            const next = works.filter(x => x.id !== w.id);
            kvSet(KEY, JSON.stringify(next)); setWorks(next);
            if (current?.id === w.id) setCurrent(null);
          }}>删除</button>
        </div>) : <p>书架是空的，生成的故事会自动收在这里。</p>)}
      </main>
      <footer style={{ padding: 10, borderTop: "1px solid #27333a33" }}>
        {error && <p role="alert" style={{ color: SEAL, fontSize: 13, marginBottom: 6 }}>{error}</p>}
        <div style={{ display: "flex", gap: 8 }}>
          {busy ? <button type="button" style={main} onClick={() => abort.current?.abort()}>落笔中，点此停止</button>
            : tab === "读" && current ? <>
              <button type="button" style={main} onClick={() => generate(current)}>续写</button>
              <button type="button" style={bar} onClick={() => navigator.clipboard.writeText(`${current.title}\n\n${current.text}`).catch(() => setError("复制失败，请长按正文复制。"))}>复制</button>
            </> : <>
              <button type="button" style={bar} onClick={randomize}>抽签配梗</button>
              <button type="button" style={main} onClick={() => generate()}>落笔成文</button>
            </>}
        </div>
      </footer>
    </div>
  );
}
