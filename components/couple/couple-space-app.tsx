"use client";

import { useEffect, useState, type ChangeEvent } from "react";
import { BookHeart, CalendarCheck, CalendarHeart, ChevronLeft, ChevronRight, ArrowUp, Heart, House, ImagePlus, Sparkles, Trash2, Images, ListChecks, MessageCircle } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import { generateCustomAppText, sendCustomAppCard } from "@/lib/custom-app-host-api";
import { readCustomAppCollection, writeCustomAppCollection } from "@/lib/custom-app-storage";
import type { InstalledCustomApp } from "@/lib/custom-app-types";
import { hydrateKvDb } from "@/lib/kv-db";
import { ensureSettingsStorageHydrated } from "@/lib/settings-storage";

const ID = "builtin.couplespace";
const HOST = { id: ID, name: "情侣空间", permissions: [], manifest: {}, assets: {} } as unknown as InstalledCustomApp;

type Post = { by: "me" | "ta"; at: number; text: string; img?: string; liked?: boolean; comments: { by: "me" | "ta"; text: string }[] };
type Space = {
    id: string; since: string; posts: Post[];
    days: { name: string; date: string }[];
    checks: { date: string; mood: string; reply: string }[];
    quiz: { date: string; q: string; ta: string; me?: string }[];
    letters: string[]; done?: string[];
};

const ymd = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const gap = (from: string, to = ymd()) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5);
const load = () => readCustomAppCollection(ID, "spaces") as unknown as Space[];
const read = (id: string): Space => load().find(s => s.id === id) ?? { id, since: ymd(), posts: [], days: [], checks: [], quiz: [], letters: [] };
const save = (s: Space) => writeCustomAppCollection(ID, "spaces", [s, ...load().filter(x => x.id !== s.id)] as unknown as Record<string, unknown>[]);
/** 下一个周年日还有几天 */
const until = (date: string) => {
    const now = new Date(ymd());
    const next = new Date(date);
    next.setUTCFullYear(now.getUTCFullYear());
    if (next < now) next.setUTCFullYear(now.getUTCFullYear() + 1);
    return Math.round((+next - +now) / 864e5);
};

/** 压缩到长边 720px，避免撑爆本地存储 */
async function shrink(file: File) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 720 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement("canvas");
    cv.width = bmp.width * k; cv.height = bmp.height * k;
    cv.getContext("2d")!.drawImage(bmp, 0, 0, cv.width, cv.height);
    return cv.toDataURL("image/jpeg", 0.75);
}

const TABS = ["首页", "动态", "相册", "打卡", "默契", "清单", "纪念日"] as const;
const NAV = [["首页", House], ["动态", MessageCircle], ["打卡", CalendarCheck], ["清单", ListChecks]] as const;
const WISHES = [
    ["出门走走", ["一起看一次日出", "去海边走走", "一起逛夜市", "坐一次摩天轮"]],
    ["在家相处", ["给对方做一顿饭", "看一场午夜电影", "一起养一盆植物", "拍一组合照"]],
    ["有点仪式感", ["雨天共撑一把伞", "互相写一封手写信", "为对方挑一件衣服", "一起过跨年夜"]],
] as const;
/** 本周一到周日 */
const week = () => Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + i); return d; });

/** 每个角色固定的 6 位配对码 */
const codeOf = (id: string) => String(Array.from(id).reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % 900000 + 100000);
const readPair = () => String(readCustomAppCollection(ID, "pair")[0]?.characterId ?? "");

const Face = ({ src, name }: { src?: string; name: string }) => src && src !== "none"
    ? <img className="face" src={src} alt={name} /> : <span className="face">{name.slice(0, 1)}</span>;
const MOODS = ["开心", "想你", "平静", "累了", "委屈"];

export function CoupleSpaceApp({ onClose }: { onClose: () => void }) {
    const [ready, setReady] = useState(false);
    const [pick, setPick] = useState("");
    const [code, setCode] = useState("");
    const [tab, setTab] = useState<(typeof TABS)[number]>("首页");
    const [text, setText] = useState("");
    const [img, setImg] = useState("");
    const [date, setDate] = useState(ymd());
    const [busy, setBusy] = useState(false);
    const [drafts, setDrafts] = useState<Record<number, string>>({});
    const [msg, setMsg] = useState("");
    const [, setTick] = useState(0);

    useEffect(() => {
        Promise.all([hydrateKvDb(), ensureSettingsStorageHydrated()]).then(() => setReady(true), () => setMsg("读取失败，请重新打开。"));
    }, []);

    const chars = ready ? loadCharacters() : [];
    const c = chars.find(x => ready && x.id === readPair());
    const target = chars.find(x => x.id === pick);
    const s = c ? read(c.id) : null;

    // 总是基于最新存档修改，避免生成期间的操作被覆盖
    const update = (id: string, fn: (s: Space) => void) => { const next = read(id); fn(next); save(next); setTick(t => t + 1); };

    async function ask(instruction: string, then: (reply: string) => void) {
        if (busy || !c) return;
        setBusy(true); setMsg(`${c.name} 正在输入…`);
        try {
            const r = await generateCustomAppText(HOST, { characterId: c.id, appTags: ["couplespace"], instruction: `这是你和用户的情侣空间。${instruction}只输出正文，不要解释。` });
            if (!r.text.trim()) throw new Error("没有收到内容");
            then(r.text.trim()); setMsg("");
        } catch (e) { setMsg(`发送失败：${e instanceof Error ? e.message : "请重试"}`); }
        finally { setBusy(false); }
    }

    const publish = () => {
        if (!c || (!text.trim() && !img)) return;
        const post: Post = { by: "me", at: Date.now(), text: text.trim(), img: img || undefined, comments: [] };
        update(c.id, x => x.posts.unshift(post));
        setText(""); setImg("");
        ask(`用户刚发了动态：「${post.text || "（一张照片，你还看不到内容）"}」。以恋人身份评论一句。`, reply =>
            update(c.id, x => x.posts.find(p => p.at === post.at)?.comments.push({ by: "ta", text: reply })));
    };

    const comment = (p: Post) => {
        const mine = (drafts[p.at] ?? "").trim();
        if (!c || !mine || busy) return;
        update(c.id, x => x.posts.find(y => y.at === p.at)?.comments.push({ by: "me", text: mine }));
        setDrafts(d => ({ ...d, [p.at]: "" }));
        ask(`动态「${p.text}」下，用户评论：「${mine}」。回复一句。`, reply =>
            update(c.id, x => x.posts.find(y => y.at === p.at)?.comments.push({ by: "ta", text: reply })));
    };

    const setPair = (id: string) => { writeCustomAppCollection(ID, "pair", id ? [{ characterId: id }] : []); setPick(""); setCode(""); setMsg(""); setText(""); setImg(""); setTab("首页"); setTick(t => t + 1); };
    const askCode = () => {
        if (!target) return;
        try {
            const body = `我的情侣空间配对码：${codeOf(target.id)}`;
            sendCustomAppCard(HOST, { characterId: target.id, title: "配对码", body, historyText: body, displayRole: "assistant" });
            setMsg(`${target.name} 把配对码发到聊天里了，去看看。`);
        } catch { setMsg("配对码没发出来，请重试。"); }
    };
    const bind = () => target && code === codeOf(target.id) ? setPair(target.id) : setMsg("配对码不对，看看聊天里 TA 发的那条。");

    const go = (t: (typeof TABS)[number]) => { setTab(t); setText(""); setImg(""); setMsg(""); };
    // 返回逐级退：子页 → 首页 → 桌面；配对页 → 选人 → 桌面
    const back = () => c ? (tab === "首页" ? onClose() : go("首页")) : target ? (setPick(""), setCode(""), setMsg("")) : onClose();
    const next = s?.days.slice().sort((x, y) => until(x.date) - until(y.date))[0];

    // 连续打卡天数（今天没打就从昨天算起）
    const has = (n: number) => s!.checks.some(x => gap(x.date) === n);
    let streak = 0;
    if (s) for (let n = has(0) ? 0 : 1; has(n); n++) streak++;
    const keys = s ? Math.floor(s.checks.length / 3) - s.letters.length : 0;
    const checked = s?.checks.find(x => x.date === ymd());
    const todayQuiz = s?.quiz.find(x => x.date === ymd());
    const answered = s?.quiz.filter(x => x.me) ?? [];

    return (
        <section className="couple">
            <header>
                <button type="button" className="back" aria-label="返回" onClick={back}><ChevronLeft size={22} /></button>
                <b>{!c ? "情侣配对" : tab === "首页" ? "情侣空间" : tab}</b>
            </header>
            <main>
                {!c || !s ? (ready && (target ? <div className="pair">
                    <Face src={target.avatar} name={target.name} />
                    <p>和 {target.name} 配对</p>
                    <input inputMode="numeric" maxLength={6} aria-label="配对码" placeholder="输入 6 位配对码" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ""))} />
                    <button type="button" className="main-btn" disabled={code.length < 6} onClick={bind}>绑定</button>
                    <button type="button" onClick={askCode}>向 TA 要配对码</button>
                    <button type="button" onClick={() => { setPick(""); setCode(""); setMsg(""); }}>换一个人</button>
                </div> : <>
                    <p className="hint">{chars.length ? "情侣空间只能绑定一个人。你想和谁配对？" : "还没有角色，请先创建一位。"}</p>
                    {chars.map(x => <button type="button" className="row" key={x.id} onClick={() => setPick(x.id)}>{x.name}</button>)}
                </>)) : <>
                    {tab === "首页" && <>
                        <h1>嗨，{c.name}在这儿</h1>
                        <div className="week" aria-label="本周打卡">{week().map((d, i) => <span key={i} className={ymd(d) === ymd() ? "today" : ""}>
                            <small>{"一二三四五六日"[i]}</small><b>{d.getDate()}</b><i data-on={s.checks.some(x => x.date === ymd(d)) || undefined} />
                        </span>)}</div>
                        <div className="card together">
                            <div className="duo"><Face name="我" /><Face src={c.avatar} name={c.name} /></div>
                            <label className="hero">
                        <span>在一起</span><strong>{gap(s.since) + 1}</strong><span>天</span>
                        <input type="date" aria-label="在一起的日期" max={ymd()} value={s.since} onChange={e => e.target.value && update(c.id, x => { x.since = e.target.value; })} />
                    </label>
                        </div>
                        <h3>今天</h3>
                        <div className="card">{([["打卡", "打卡", !!checked, CalendarCheck], ["默契", "默契一问", !!todayQuiz?.me, BookHeart]] as const).map(([t, label, done, Icon]) => <button type="button" className="line" key={t} onClick={() => go(t)}>
                            <Icon size={20} /><b>{label}</b><small>{done ? "已完成" : "去完成"}</small><ChevronRight size={16} />
                        </button>)}</div>
                        <h3>我们的</h3>
                        <div className="pairs">
                            <button type="button" onClick={() => go("相册")}><Images size={20} /><b>相册</b><small>{s.posts.filter(p => p.img).length} 张照片</small></button>
                            <button type="button" onClick={() => go("纪念日")}><CalendarHeart size={20} /><b>纪念日</b><small>{next ? (until(next.date) ? `${next.name} 还有 ${until(next.date)} 天` : `今天是${next.name}`) : "添加第一个"}</small></button>
                        </div>
                        <button type="button" className="unbind" onClick={() => window.confirm(`和${c.name}解除配对？记录会保留，重新配对后还在。`) && setPair("")}>解除配对</button>
                    </>}

                    {tab === "清单" && WISHES.map(([group, items]) => <div className="card" key={group}>
                        <h3>{group}<small>{items.filter(w => s.done?.includes(w)).length}/{items.length}</small></h3>
                        {items.map(w => <label className="wish" key={w}>
                            <input type="checkbox" checked={!!s.done?.includes(w)} onChange={e => update(c.id, x => { x.done = e.target.checked ? [...(x.done ?? []), w] : (x.done ?? []).filter(d => d !== w); })} />{w}
                        </label>)}
                    </div>)}

                    {tab === "动态" && <>
                        <div className="composer card">
                        <textarea value={text} onChange={e => setText(e.target.value)} placeholder="说点什么给 TA" />
                        {img && <div className="preview"><img src={img} alt="待发布的照片" /><button type="button" onClick={() => setImg("")}>移除</button></div>}
                        <div className="bar">
                            <label className="icon" aria-label={img ? "换一张照片" : "添加照片"}><ImagePlus size={20} /><input type="file" accept="image/*" hidden onChange={(e: ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; if (f) shrink(f).then(setImg, () => setMsg("这张图片读不了")); }} /></label>
                            <button type="button" className="send" onClick={publish} disabled={busy || (!text.trim() && !img)} aria-label="发布"><ArrowUp size={18} /></button>
                        </div>
                        </div>
                        <button type="button" className="peek" disabled={busy} onClick={() => ask("发一条你此刻想让对方看到的动态，写你正在做的事，80字内。", r => update(c.id, x => x.posts.unshift({ by: "ta", at: Date.now(), text: r, comments: [] })))}><Sparkles size={14} />看看 TA 在干嘛</button>
                        {s.posts.map(p => <article key={p.at}>
                            <div className="who">
                                <Face src={p.by === "me" ? undefined : c.avatar} name={p.by === "me" ? "我" : c.name} />
                                <div><b>{p.by === "me" ? "我" : c.name}</b><small>{new Date(p.at).toLocaleString("zh-CN", { month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" })}</small></div>
                            </div>
                            <p>{p.text}</p>
                            {p.img && <img src={p.img} alt="动态配图" />}
                            {p.comments.map((m, i) => <p className="reply" key={i}><b>{m.by === "me" ? "我" : c.name}：</b>{m.text}</p>)}
                            <div className="acts">
                                <button type="button" aria-label="赞" aria-pressed={!!p.liked} onClick={() => update(c.id, x => { const y = x.posts.find(z => z.at === p.at); if (y) y.liked = !y.liked; })}><Heart size={18} fill={p.liked ? "currentColor" : "none"} />{p.liked ? "已喜欢" : "喜欢"}</button>
                                                                <button type="button" aria-label="删除" onClick={() => window.confirm("删除这条动态？") && update(c.id, x => { x.posts = x.posts.filter(z => z.at !== p.at); })}><Trash2 size={17} /></button>
                            </div>
                            <div className="say">
                                <input value={drafts[p.at] ?? ""} placeholder="写评论" aria-label="写评论" onChange={e => setDrafts(d => ({ ...d, [p.at]: e.target.value }))} onKeyDown={e => e.key === "Enter" && !e.nativeEvent.isComposing && comment(p)} />
                                <button type="button" disabled={busy || !drafts[p.at]?.trim()} aria-label="发送评论" onClick={() => comment(p)}><ArrowUp size={16} /></button>
                            </div>
                        </article>)}
                    </>}

                    {tab === "相册" && (s.posts.some(p => p.img)
                        ? <div className="album">{s.posts.filter(p => p.img).map(p => <img key={p.at} src={p.img} alt={p.text || "照片"} />)}</div>
                        : <p className="hint">在动态里发照片，就会收进这里。</p>)}

                    {tab === "打卡" && <>
                        <p className="hint">连续 {streak} 天，累计 {s.checks.length} 天。每累计 3 天得一把钥匙，可以拆一封 TA 的密信。</p>
                        {checked ? <article><small>今天：{checked.mood}</small><p>{checked.reply}</p></article>
                            : <div className="moods">{MOODS.map(m => <button type="button" key={m} disabled={busy} onClick={() => ask(`用户今天打卡，心情是「${m}」。回应一两句。`, reply => update(c.id, x => { x.checks.unshift({ date: ymd(), mood: m, reply }); }))}>{m}</button>)}</div>}
                        <button type="button" className="row" disabled={busy || keys < 1} onClick={() => ask("写一封平时不好意思当面说的密信，引用你们真实的经历，不编造，200字内。", r => update(c.id, x => { x.letters.unshift(r); }))}>用钥匙拆信（剩 {Math.max(0, keys)} 把）</button>
                        {s.letters.map((l, i) => <article key={i}><p>{l}</p></article>)}
                    </>}

                    {tab === "默契" && <>
                        <p className="hint">TA 先答好封起来，你答完才揭晓。已答 {answered.length} 题。</p>
                        {!todayQuiz && <button type="button" className="row" disabled={busy} onClick={() => ask(`出一道了解彼此的情侣问题，别和这些重复：${s.quiz.slice(0, 20).map(x => x.q).join("；")}。然后给出你自己的答案。格式固定为两行：第一行问题，第二行起是答案。`, r => {
                            const [q, ...rest] = r.split("\n").filter(Boolean);
                            if (!rest.length) return setMsg("题目格式不对，请再抽一次。");
                            update(c.id, x => { x.quiz.unshift({ date: ymd(), q, ta: rest.join("\n") }); });
                        })}>抽今天的题</button>}
                        {s.quiz.map(x => <article key={x.date}>
                            <small>{x.date}</small><p><b>{x.q}</b></p>
                            {x.me ? <><p>我：{x.me}</p><p>{c.name}：{x.ta}</p></> : <>
                                <textarea value={text} onChange={e => setText(e.target.value)} placeholder="你的答案（TA 的还封着）" />
                                <button type="button" onClick={() => { if (!text.trim()) return; update(c.id, y => { const z = y.quiz.find(q => q.date === x.date); if (z) z.me = text.trim(); }); setText(""); }}>交卷揭晓</button>
                            </>}
                        </article>)}
                    </>}

                    {tab === "纪念日" && <>
                        <input value={text} onChange={e => setText(e.target.value)} placeholder="纪念日名称" />
                        <div className="bar">
                            <input type="date" value={date} onChange={e => setDate(e.target.value)} />
                            <button type="button" onClick={() => { if (!text.trim() || !date) return; update(c.id, x => { x.days.push({ name: text.trim(), date }); }); setText(""); }}>添加</button>
                        </div>
                        {s.days.map((d, i) => <article key={i}>
                            <p><b>{d.name}</b> {until(d.date) ? `还有 ${until(d.date)} 天` : "就是今天"}</p>
                            <small>{d.date}</small>
                            <button type="button" onClick={() => update(c.id, x => { x.days.splice(i, 1); })}>删除</button>
                        </article>)}
                    </>}
                </>}
            </main>
            <p className="status" aria-live="polite">{msg}</p>
            {c && <nav className="dock">{NAV.map(([t, Icon]) => <button type="button" key={t} aria-current={t === tab || undefined} onClick={() => go(t)}><Icon size={20} />{t}</button>)}</nav>}
        </section>
    );
}
