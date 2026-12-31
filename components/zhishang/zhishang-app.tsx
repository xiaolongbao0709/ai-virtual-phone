"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { simpleLLMCall } from "@/lib/api-helpers";
import { loadApiConfigs, loadBindingConfig, loadPresets, loadRegexes, loadUserIdentities, loadWorldBooks } from "@/lib/settings-storage";
import { applyAllOutputRegex } from "@/lib/llm-prompt-assembler";
import { kvGet, kvSet, registerKvMigration } from "@/lib/kv-db";
import { CLEANERS, PRESETS, STYLES, TROPE_GROUPS, WORLDS, type Item } from "./data";
import { createOrGetSession, loadChatContacts, pushChatMessage } from "@/lib/chat-storage";
import { loadCharacters } from "@/lib/character-storage";
import { Splash } from "./splash";
import { Adder, toRegex, type Custom, type Kind } from "./adder";

const SHELF = "zhishang-shelf-v1";
registerKvMigration(SHELF);
// 每次启动 Float 后只播一次开屏
let splashShown = false;
const HEADS = ["春山", "长夜", "旧雨", "雾中", "潮汐", "雪线", "南窗", "半城", "月背", "晚风", "白昼", "无人"];
const TAILS = ["来信", "未眠", "有回声", "借你一程", "不归客", "与灯", "纪事", "尽头", "慢半拍", "落款处", "第七页", "等一场晴"];
const any = (words: string[]) => words[Math.floor(Math.random() * words.length)];
const CUSTOM = "zhishang-custom-v1", PREFS = "zhishang-prefs-v1";
registerKvMigration(CUSTOM);
registerKvMigration(PREFS);
function readJson<T>(key: string, fallback: T): T {
    try { return JSON.parse(kvGet(key) || "null") ?? fallback; } catch { return fallback; }
}
// 章节之间用换页符分隔，旧收藏没有换页符，就是单章
const BREAK = "\f";
const plain = (text: string) => text.split(BREAK).join("\n\n");
type Story = { id: number; title: string; text: string };

const PATHS = {
    back: "M15 5l-7 7 7 7",
    shelf: "M5 4v16M10 4v16M14 5l5 14",
    copy: "M9 9h11v11H9zM5 15H4V4h11v1",
    save: "M6 4h12v16l-6-4-6 4z",
    plus: "M12 5v14M5 12h14", pen: "M4 20l4-1L19 8l-3-3L5 16zM14 7l3 3", next: "M5 12h14M13 6l6 6-6 6",
    tag: "M4 4h8l8 8-8 8-8-8zM8 8h.01", type: "M5 6h14M12 6v13", list: "M8 7h12M8 12h12M8 17h12M4 7h.01M4 12h.01M4 17h.01",
    globe: "M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c-5 5-5 13 0 18 5-5 5-13 0-18", filter: "M4 5h16l-6 8v6l-4-2v-4z",
    dial: "M4 8h10M18 8h2M4 16h2M10 16h10M16 6v4M8 14v4", heart: "M12 20C2 13 4 5 9 5c2 0 3 2 3 2s1-2 3-2c5 0 7 8-3 15z",
    talk: "M5 5h14v11H9l-4 4z", star: "M12 4l2 6 6 2-6 2-2 6-2-6-6-2 6-2z", fork: "M6 4v16M18 4v4c0 5-12 3-12 9",
    wave: "M3 12h4l3-7 4 14 3-7h4", spark: "M12 3v5M12 16v5M3 12h5M16 12h5", bell: "M7 16v-6a5 5 0 0110 0v6l2 2H5zM10 21h4",
    send: "M4 11l16-7-7 16-2-7z",
    trash: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13",
};
const Icon = ({ d }: { d: keyof typeof PATHS }) => (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={PATHS[d]} /></svg>
);

function readShelf(): Story[] {
    try { return JSON.parse(kvGet(SHELF) || "[]"); } catch { return []; }
}

export function ZhishangApp({ onClose }: { onClose: () => void }) {
    const [splash, setSplash] = useState(() => !splashShown);
    const hideSplash = useCallback(() => { splashShown = true; setSplash(false); }, []);
    const [cast] = useState(loadCharacters);
    const [selves] = useState(loadUserIdentities);
    const [charId, setCharId] = useState("");
    const [selfId, setSelfId] = useState("");
    const [bookTitle, setBookTitle] = useState("");
    const [ch, setCh] = useState(0);
    const [whole, setWhole] = useState(false);
    const [apis] = useState(loadApiConfigs);
    const [myPresets] = useState(loadPresets);
    const [myRegexes] = useState(loadRegexes);
    const [apiId, setApiId] = useState(() => loadBindingConfig().globalDefaults.apiConfigId || apis[0]?.id || "");
    const [fandom, setFandom] = useState("");
    const [a, setA] = useState("");
    const [b, setB] = useState("");
    const [idea, setIdea] = useState("");
    const [words, setWords] = useState(1500);
    const [prefs] = useState(() => readJson(PREFS, { picked: ["清冷留白", "原著向", "去思考标签", "收紧空行"], presetId: "", regexIds: [] as string[], bookIds: [] as string[] }));
    const [picked, setPicked] = useState(prefs.picked);
    const [presetId, setPresetId] = useState(prefs.presetId);
    const [regexIds, setRegexIds] = useState(prefs.regexIds);
    const [books] = useState(loadWorldBooks);
    const [bookIds, setBookIds] = useState(prefs.bookIds);
    const [mine, setMine] = useState(() => readJson<Custom[]>(CUSTOM, []));
    useEffect(() => kvSet(PREFS, JSON.stringify({ picked, presetId, regexIds, bookIds })), [picked, presetId, regexIds, bookIds]);
    const [view, setView] = useState<"write" | "read" | "shelf">("write");
    const [story, setStory] = useState<Story | null>(null);
    const [shelf, setShelf] = useState(readShelf);
    const [busy, setBusy] = useState(false);
    const [note, setNote] = useState("");
    const abort = useRef<AbortController | null>(null);
    useEffect(() => () => abort.current?.abort(), []);

    const [group, setGroup] = useState(Object.keys(TROPE_GROUPS)[0]);
    const [panel, setPanel] = useState("");
    const [urge, setUrge] = useState(false);
    const [hint, setHint] = useState("");
    const [aside, setAside] = useState<{ title: string; text: string } | null>(null);
    const [editing, setEditing] = useState(false);
    const [greeting, setGreeting] = useState("");
    const friends = panel === "聊天" ? loadChatContacts().flatMap(c => {
        const who = loadCharacters().find(x => x.id === c.characterId);
        return who ? [{ id: c.id, name: c.nickname || who.name }] : [];
    }) : [];
    // 作为我发出的普通文字消息写进聊天记录，角色下次回复时就能读到全文
    function sendTo(friend: { id: string; name: string }) {
        if (!story) return;
        const content = urge ? [greeting.trim(), `《${story.title}》什么时候出下一章？快帮我催更。`].filter(Boolean).join("\n\n")
            : [greeting.trim(), whole ? `（分享给你一篇同人文《${story.title}》，全文如下）` : `（分享给你同人文《${story.title}》第 ${at + 1} 章）`, whole ? plain(story.text) : chapters[at]].filter(Boolean).join("\n\n");
        try {
            pushChatMessage({ sessionId: createOrGetSession(friend.id).id, role: "user", content });
        } catch { return setNote("发送失败，请重试"); }
        setPanel(""); setGreeting("");
        setNote(`已发给${friend.name}，去聊天里让 TA 回复`);
    }
    const toggle = (n: string) => setPicked(p => p.includes(n) ? p.filter(x => x !== n) : [...p, n]);
    const pick = (items: Item[]) => items.filter(i => picked.includes(i.n)).map(i => `${i.n}：${i.p}`).join("\n");

    const own = (k: Kind) => mine.filter(c => c.kind === k);
    const groups: Record<string, Item[]> = { ...TROPE_GROUPS, 我的: own("梗") };
    const styles = [...STYLES, ...own("文风")], presets = [...PRESETS, ...own("预设")], worlds = [...WORLDS, ...own("世界")];
    const cleaners = [...CLEANERS, ...own("正则").map(c => ({ n: c.n, p: c.p, run: (t: string) => t.replace(toRegex(c.p), c.to ?? "") }))];
    const allTropes = Object.values(groups).flat();
    const taken = [...allTropes, ...styles, ...presets, ...worlds, ...cleaners].map(i => i.n);
    const saveMine = (next: Custom[]) => {
        const gone = mine.filter(c => !next.includes(c)).map(c => c.n);
        setPicked(p => p.filter(n => !gone.includes(n)));
        setMine(next); kvSet(CUSTOM, JSON.stringify(next));
    };
    const adder = (kind: Kind) => <Adder kind={kind} mine={mine} taken={taken} onChange={saveMine} />;

    // 常驻条目总是带上；其余条目在设定文字里出现关键词时带上
    const lore = (context: string) => books.filter(w => bookIds.includes(w.id)).flatMap(w => w.entries)
        .filter(e => !e.disable && (e.constant || e.key.split(/[,，]/).some(k => {
            if (!k.trim()) return false;
            if (!e.use_regex) return context.includes(k.trim());
            try { return toRegex(k.trim()).test(context); } catch { return false; }
        })))
        .sort((x, y) => x.insertion_order - y.insertion_order).map(e => e.content).join("\n");
    const chosen = allTropes.filter(t => picked.includes(t.n));

    async function generate(previous?: Story, direction = "") {
        const api = apis.find(c => c.id === apiId);
        if (!api) return setNote("还没有可用的 API，请先到「设置」里添加");
        if (!previous && (!a.trim() || !b.trim())) return setNote("先写下两位主角的名字");
        const preset = myPresets.find(p => p.id === presetId);
        const order = new Map(preset?.prompt_order?.map(o => [o.identifier, o.enabled]));
        const presetText = (preset?.prompts ?? [])
            .filter(p => order.get(p.identifier) ?? (p as { enabled?: boolean }).enabled !== false)
            .map(p => (p as { content?: string }).content || "").filter(Boolean).join("\n")
            .replace(/\{\{char\}\}/gi, a).replace(/\{\{user\}\}/gi, b);
        const system = [presetText, "你是一位中文同人小说作者。第一行只写标题，之后直接写正文，不解释、不寒暄。涉及未成年角色时，不写任何性或性暗示内容。",
            pick(styles) && `文风（可融合）：\n${pick(styles)}`, pick(presets) && `写作要求：\n${pick(presets)}`].filter(Boolean).join("\n\n");
        const user = previous
            ? `以下是已写的故事，请接着写下一章，约 ${words} 字${direction && `，走向：${direction}`}，不要重复，不要标题：\n\n${plain(previous.text).slice(-6000)}`
            : [`作品：${fandom || "原创"}`, `主角：${a} 与 ${b}`, pick(allTropes) && `情节元素：\n${pick(allTropes)}`, idea && `补充：${idea}`, `篇幅约 ${words} 字`, bookTitle.trim() && `书名固定为《${bookTitle.trim()}》，第一行原样写它`].filter(Boolean).join("\n");

        const world = [pick(worlds), lore([fandom, a, b, idea, user, previous?.text.slice(-6000)].join("\n"))].filter(Boolean).join("\n");
        const fullSystem = world ? `${system}\n\n世界设定：\n${world.replace(/\{\{char\}\}/gi, a).replace(/\{\{user\}\}/gi, b)}` : system;

        // 选中的角色与身份：把人设一起交给模型
        const role = cast.find(c => c.id === charId);
        const self = selves.find(i => i.id === selfId);
        const people = [
            role && `【${role.name}】\n${[role.persona, role.personality].filter(Boolean).join("\n")}`,
            self && `【${self.name}】\n${[self.gender && `性别：${self.gender}`, self.age && `年龄：${self.age}`, self.occupation && `身份：${self.occupation}`, self.bio, self.customSettings].filter(Boolean).join("\n")}`,
        ].filter(Boolean).join("\n\n").replace(/\{\{char\}\}/gi, a).replace(/\{\{user\}\}/gi, b);

        setBusy(true); setNote(""); setPanel(""); setAside(null); setEditing(false);
        abort.current = new AbortController();
        const res = await simpleLLMCall(api, [{ role: "system", content: people ? `${fullSystem}\n\n人物设定：\n${people}` : fullSystem }, { role: "user", content: user }],
            { temperature: preset?.temperature ?? 0.9, max_tokens: Math.max(4000, words * 3), signal: abort.current.signal, label: "纸上风月" });
        setBusy(false);
        if (abort.current.signal.aborted) return;
        if (!res.content) return setNote(res.error || "模型没有返回内容，请重试");
        let text = cleaners.filter(c => picked.includes(c.n)).reduce((t, c) => c.run(t), res.content);
        text = applyAllOutputRegex(text, myRegexes.filter(r => regexIds.includes(r.id))).trim();
        if (res.wasTruncated) setNote("篇幅到达上限，可点「续写」");
        if (previous) {
            update({ ...previous, text: `${previous.text}${BREAK}${text}` });
            setCh(previous.text.split(BREAK).length);
        } else {
            setCh(0);
            const [head, ...rest] = text.split("\n");
            const first = head.replace(/[#*《》]/g, "").trim();
            const custom = bookTitle.trim();
            // 自定义书名时，模型可能没写标题行，长的首行按正文保留
            const hasHead = !custom || first === custom || first.length <= 20;
            setStory({ id: Date.now(), title: custom || first, text: (hasHead ? rest.join("\n") : text).trim() });
        }
        setView("read");
    }

    const persist = (next: Story[]) => { setShelf(next); kvSet(SHELF, JSON.stringify(next)); };
    // 改过的正文如果已收藏，书架里一起更新
    const update = (next: Story) => { setStory(next); if (shelf.some(x => x.id === next.id)) persist(shelf.map(x => x.id === next.id ? next : x)); };

    const chapters = story ? story.text.split(BREAK) : [""];
    const at = Math.min(ch, chapters.length - 1);
    const turn = (n: number) => { setCh(n); setAside(null); setEditing(false); setPanel(""); setNote(""); };
    const setChapter = (value: string) => story && update({ ...story, text: chapters.map((c, i) => i === at ? value : c).join(BREAK) });

    async function runTool(name: string, task: string) {
        const api = apis.find(c => c.id === apiId);
        if (!api || !story) return setNote("还没有可用的 API，请先到「设置」里添加");
        setBusy(true); setNote(""); setPanel(""); setAside(null); setEditing(false);
        abort.current = new AbortController();
        const res = await simpleLLMCall(api, [
            { role: "system", content: "你是中文同人小说的编辑与作者。只输出要求的内容，不寒暄。涉及未成年角色时，不写任何性或性暗示内容。" },
            { role: "user", content: `${task}\n\n《${story.title}》\n${name === "全章润色" ? chapters[at] : name === "全书纲要" ? plain(story.text).slice(-8000) : chapters[at].slice(-8000)}` },
        ], { max_tokens: Math.max(4000, chapters[at].length * 2), signal: abort.current.signal, label: "纸上风月" });
        setBusy(false);
        if (abort.current.signal.aborted) return;
        if (!res.content) return setNote(res.error || "模型没有返回内容，请重试");
        const text = CLEANERS[0].run(res.content).trim();
        if (name === "全章润色") {
            if (res.wasTruncated) return setNote("润色结果不完整，已保留原文");
            setChapter(text); setNote("已润色");
        } else if (name === "暗线") {
            setStory({ id: Date.now(), title: `${story.title} · 暗线`, text }); setCh(0); setNote("暗线是新的一篇，喜欢可以收藏");
        } else setAside({ title: name, text });
    }

    const chips = (items: Item[]) => (
        <div className="zs-chips">{items.map(i => (
            <button key={i.n} aria-pressed={picked.includes(i.n)} title={i.p} onClick={() => toggle(i.n)}>{i.n}</button>
        ))}</div>
    );

    type Tile = [string, keyof typeof PATHS, () => void];
    const show = (name: string) => () => setPanel(name);
    const tiles: Tile[] = view === "read" && story ? [
        ["写下一章", "next", () => generate(story)], ["目录", "list", show("目录")], ["导演台", "pen", show("导演台")],
        ["递交聊天", "send", () => { setUrge(false); setPanel("聊天"); }], ["角色催更", "bell", () => { setUrge(true); setPanel("聊天"); }],
        ["隐秘窥心", "heart", () => runTool("隐秘窥心", "写出主角在结尾处没说出口的心里话。")],
        ["本章说", "talk", () => runTool("本章说", "挑三句原文，让两位主角各自用口吻批注。")],
        ["宿命回响", "star", () => runTool("宿命回响", "写一段故事落幕后两人的余味心境。")],
        ["暗流心电", "wave", () => runTool("暗流心电", "分析本章的情感暗流、双方博弈与张力走势，给出 0 到 100 的张力指数。")],
        ["IF 暗线", "fork", show("IF 暗线")], ["全书纲要", "list", () => runTool("全书纲要", "梳理现有剧情，并推演后续分卷大纲。")],
        ["全章润色", "spark", () => runTool("全章润色", "润色全文，保持情节、人称和篇幅，只输出正文。")],
        ["修撰正文", "type", () => { setEditing(true); setPanel(""); }],
        ["复制全文", "copy", () => { setPanel(""); navigator.clipboard.writeText(`${story.title}\n\n${plain(story.text)}`).then(() => setNote("已复制"), () => setNote("复制失败，请长按选取")); }],
        ["收藏", "save", () => { persist([story, ...shelf.filter(x => x.id !== story.id)]); setNote("已收藏"); setPanel(""); }],
        ["书架", "shelf", () => { setPanel(""); setView("shelf"); }],
        ...(chapters.length > 1 ? [["删除本章", "trash", () => {
            if (!confirm(`删除第 ${at + 1} 章？`)) return;
            update({ ...story, text: chapters.filter((_, i) => i !== at).join(BREAK) }); turn(Math.max(0, at - 1));
        }] as Tile] : []),
        ["删除本篇", "trash", () => {
            if (!confirm(`删除《${story.title}》？`)) return;
            persist(shelf.filter(x => x.id !== story.id)); setStory(null); setPanel(""); setView("write");
        }],
    ] : [
        ["落笔", "pen", () => generate()], ["角色", "heart", show("角色")], ["我的身份", "talk", show("身份")], ["梗", "tag", show("梗")], ["文风", "type", show("文风")], ["预设", "list", show("预设")],
        ["世界书", "globe", show("世界")], ["正则", "filter", show("正则")], ["篇幅接口", "dial", show("篇幅接口")],
        ["书架", "shelf", () => { setPanel(""); setView("shelf"); }],
    ];
    const flip = (set: typeof setRegexIds, id: string) => set(x => x.includes(id) ? x.filter(i => i !== id) : [...x, id]);
    const mineChips = (list: { id: string; name?: string }[], on: string[], set: typeof setRegexIds) => (
        <div className="zs-chips">{list.map(x => <button key={x.id} aria-pressed={on.includes(x.id)} onClick={() => flip(set, x.id)}>{x.name}</button>)}</div>
    );

    return (
        <div className="zs">
            {splash && <Splash onDone={hideSplash} />}
            <header>
                <button aria-label="返回" disabled={busy} onClick={() => { setPanel(""); if (view === "write") onClose(); else setView("write"); }}><Icon d="back" /></button>
            </header>
            <main key={view === "read" ? `${story?.id}-${at}` : view}>
                {view === "write" && <>
                    <div className="zs-hero">
                        <p>把没写完的那一页，<br />交给风和月。</p>
                        <h1>纸上风月</h1>
                    </div>
                    <section className="zs-cp">
                        <input value={fandom} onChange={e => setFandom(e.target.value)} placeholder="出自哪部作品" aria-label="作品" />
                        <input value={a} onChange={e => { setA(e.target.value); setCharId(""); }} placeholder="他 / 她" aria-label="主角一" />
                        <button className="zs-pick" onClick={show("角色")}>{charId ? "换一位角色" : "从角色里选"}</button>
                        <input value={b} onChange={e => { setB(e.target.value); setSelfId(""); }} placeholder="与另一个人" aria-label="主角二" />
                        <button className="zs-pick" onClick={show("身份")}>{selfId ? "换一个身份" : "用我的身份"}</button>
                    </section>
                    <section className="zs-title">
                        <input value={bookTitle} onChange={e => setBookTitle(e.target.value)} placeholder="书名，留空则由模型起" aria-label="书名" />
                        <button className="zs-pick" onClick={() => setBookTitle(`${any(HEADS)}${any(TAILS)}`)}>随机书名</button>
                    </section>
                    <p className="zs-chosen">{picked.join("　")}</p>
                </>}
                {view === "read" && story && <article>
                    {editing ? <input value={story.title} onChange={e => update({ ...story, title: e.target.value })} aria-label="书名" /> : <h3>{story.title}<small>第 {at + 1} 章</small></h3>}
                    {editing ? <>
                        <textarea rows={18} value={chapters[at]} onChange={e => setChapter(e.target.value)} aria-label="正文" />
                        <button onClick={() => setEditing(false)}>改好了</button>
                    </> : chapters[at].split("\n").filter(Boolean).map((l, i) => <p key={i}>{l}</p>)}
                    {aside && <aside ref={el => el?.scrollIntoView({ block: "nearest" })}>
                        <h4>{aside.title}</h4>{aside.text.split("\n").filter(Boolean).map((l, i) => <p key={i}>{l}</p>)}
                    </aside>}
                </article>}
                {view === "shelf" && <div className="zs-shelf">
                    <h2>书架</h2>
                    {shelf.length === 0 && <p>还是空的。写完一篇后点收藏，就会放在这里。</p>}
                    {shelf.map(x => <div key={x.id}>
                        <button onClick={() => { setStory(x); setCh(0); setAside(null); setEditing(false); setView("read"); }}><b>{x.title}</b><span>共 {x.text.split(BREAK).length} 章　{plain(x.text).slice(0, 36)}</span></button>
                        <button aria-label={`删除 ${x.title}`} onClick={() => confirm(`删除《${x.title}》？`) && persist(shelf.filter(y => y.id !== x.id))}><Icon d="trash" /></button>
                    </div>)}
                </div>}
            </main>
            {view !== "shelf" && <footer>
                <div className="zs-bar">
                    <button className="zs-plus" aria-label="功能面板" aria-expanded={!!panel} onClick={() => setPanel(panel ? "" : "all")}><Icon d="plus" /></button>
                    <span role="status">{busy ? "落笔中" : note}</span>
                    {view === "read" && story && !busy && <nav className="zs-turn">
                        <button disabled={at === 0} onClick={() => turn(at - 1)}>上一章</button>
                        <button aria-label="章节目录" onClick={() => setPanel("目录")}>{at + 1} / {chapters.length}</button>
                        <button disabled={at === chapters.length - 1} onClick={() => turn(at + 1)}>下一章</button>
                    </nav>}
                    {busy && <button onClick={() => abort.current?.abort()}>停笔</button>}
                </div>
                {panel && !busy && <div className="zs-panel">
                    {panel === "all" ? <div className="zs-grid">{tiles.map(([name, icon, run]) => (
                        <button key={name} onClick={run}><i><Icon d={icon} /></i>{name}</button>
                    ))}</div> : <>
                        <button className="zs-up" onClick={() => setPanel("all")}><Icon d="back" />{panel}</button>
                        {panel === "目录" && <div className="zs-toc">{chapters.map((c, i) => (
                            <button key={i} aria-current={i === at} onClick={() => turn(i)}><b>第 {i + 1} 章</b><span>{c.slice(0, 22)}</span></button>
                        ))}</div>}
                        {panel === "角色" && <>
                            {cast.length === 0 && <p>还没有角色，先去角色页创建一位。</p>}
                            <div className="zs-chips">{cast.map(c => <button key={c.id} aria-pressed={charId === c.id}
                                onClick={() => { setCharId(c.id); setA(c.name); setPanel(""); }}>{c.name}</button>)}</div>
                        </>}
                        {panel === "身份" && <>
                            {selves.length === 0 && <p>还没有 user 身份，先到「设置」里添加。</p>}
                            <div className="zs-chips">{selves.map(i => <button key={i.id} aria-pressed={selfId === i.id}
                                onClick={() => { setSelfId(i.id); setB(i.name); setPanel(""); }}>{i.name}</button>)}</div>
                        </>}
                        {panel === "梗" && <>
                            <nav className="zs-tabs">{Object.keys(groups).map(g => <button key={g} aria-current={g === group} onClick={() => setGroup(g)}>{g}</button>)}</nav>
                            {chips(groups[group])}{adder("梗")}
                        </>}
                        {panel === "文风" && <>{chips(styles)}{adder("文风")}</>}
                        {panel === "预设" && <>{chips(presets)}{adder("预设")}
                            {myPresets.length > 0 && <select value={presetId} onChange={e => setPresetId(e.target.value)} aria-label="叠加我的预设">
                                <option value="">不叠加我的预设</option>
                                {myPresets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                            </select>}
                        </>}
                        {panel === "世界" && <>{chips(worlds)}{mineChips(books, bookIds, setBookIds)}{adder("世界")}</>}
                        {panel === "正则" && <>{chips(cleaners)}{mineChips(myRegexes, regexIds, setRegexIds)}{adder("正则")}</>}
                        {panel === "篇幅接口" && <>
                            <textarea rows={3} value={idea} onChange={e => setIdea(e.target.value)} placeholder="还想看见什么，写在这里" aria-label="补充设定" />
                            <div className="zs-chips">{[800, 1500, 3000].map(n => <button key={n} aria-pressed={words === n} onClick={() => setWords(n)}>{n} 字</button>)}</div>
                            <select value={apiId} onChange={e => setApiId(e.target.value)} aria-label="模型接口">
                                {apis.map(c => <option key={c.id} value={c.id}>{c.name || c.defaultModel}</option>)}
                            </select>
                        </>}
                        {(panel === "导演台" || panel === "IF 暗线") && story && <>
                            <textarea rows={3} value={hint} onChange={e => setHint(e.target.value)} placeholder={panel === "导演台" ? "下一段想怎么走" : "在哪个转折点分叉"} />
                            <button onClick={() => panel === "导演台" ? generate(story, hint) : runTool("暗线", `从这个转折分叉，写一段平行走向的正文：${hint || "结局处的另一个选择"}`)}>开拍</button>
                        </>}
                        {panel === "聊天" && <>
                            {!urge && <nav className="zs-tabs">{[false, true].map(v => <button key={String(v)} aria-current={whole === v} onClick={() => setWhole(v)}>{v ? "发整本" : "只发本章"}</button>)}</nav>}
                            <input value={greeting} onChange={e => setGreeting(e.target.value)} placeholder="附一句话（可不填）" aria-label="附言" />
                            {friends.length === 0 && <p>聊天里还没有角色，先去添加一位。</p>}
                            <div className="zs-chips">{friends.map(f => <button key={f.id} onClick={() => sendTo(f)}>发给 {f.name}</button>)}</div>
                        </>}
                    </>}
                </div>}
            </footer>}
        </div>
    );
}
