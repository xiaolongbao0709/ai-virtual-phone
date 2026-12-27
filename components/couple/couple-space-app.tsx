"use client";

import { Fragment, useEffect, useState, type ChangeEvent } from "react";
import { Mail, ArrowUp, Circle, CircleCheck, Heart, ImagePlus, Plus, Sparkles, Trash2, BookHeart, CalendarCheck, CalendarHeart, History, Settings, Unlink, HeartOff, Images, ListChecks, MessageCircle } from "lucide-react";
import { PageShell } from "@/components/ui/page-shell";
import { MenuGroup } from "@/components/ui/menu-group";
import { ConfirmDialog } from "@/components/ui/modal";
import { TimeCapsuleApp } from "@/components/diary/time-capsule-app";
import { addCapsules, loadCapsules } from "@/lib/time-capsule";
import { loadCharacters } from "@/lib/character-storage";
import { hydrateChatStorage } from "@/lib/chat-storage";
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
    letters: string[]; done?: string[]; wishes?: string[]; misses?: { at: number; reply: string }[];
    capsules?: { at: number; open: string; mine: string; ta?: string }[]; invite?: { wish: string; reply: string };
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

const TABS = ["首页", "动态", "相册", "打卡", "默契", "清单", "纪念日", "回忆", "胶囊", "设置"] as const;
const WISHES = [
    ["出门走走", ["一起看一次日出", "去海边走走", "一起逛夜市", "坐一次摩天轮"]],
    ["在家相处", ["给对方做一顿饭", "看一场午夜电影", "一起养一盆植物", "拍一组合照"]],
    ["有点仪式感", ["雨天共撑一把伞", "互相写一封手写信", "为对方挑一件衣服", "一起过跨年夜"]],
] as const;
/** 下一个"在一起"里程碑：每满 100 天，或整周年（按 365 天） */
const milestone = (days: number) => {
    const hundred = Math.ceil((days + 1) / 100) * 100, year = Math.ceil((days + 1) / 365) * 365;
    return year < hundred ? { name: `在一起 ${year / 365} 周年`, left: year - days } : { name: `在一起 ${hundred} 天`, left: hundred - days };
};
/** 本周一到周日 */
const week = () => Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + i); return d; });

/** 每个角色固定的 6 位配对码 */
const codeOf = (id: string) => String(Array.from(id).reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % 900000 + 100000);
const readPair = () => String(readCustomAppCollection(ID, "pair")[0]?.characterId ?? "");

const Face = ({ src, name }: { src?: string | null; name: string }) => src && src !== "none"
    ? <img className="face" src={src} alt={name} /> : <span className="face">{name.slice(0, 1)}</span>;
const MOODS = ["开心", "想你", "平静", "累了", "委屈"];

export function CoupleSpaceApp({ onClose, initialPick }: { onClose: () => void; initialPick?: string }) {
    const [ready, setReady] = useState(false);
    const [pick, setPick] = useState(initialPick ?? "");
    const [code, setCode] = useState(initialPick ? codeOf(initialPick) : "");
    const [answers, setAnswers] = useState<Record<string, string>>({});
    const [zoom, setZoom] = useState("");
    const [confirming, setConfirming] = useState(false);
    const [tab, setTab] = useState<(typeof TABS)[number]>("首页");
    const [text, setText] = useState("");
    const [img, setImg] = useState("");
    const [date, setDate] = useState(ymd());
    const [busy, setBusy] = useState(false);
    const [drafts, setDrafts] = useState<Record<number, string>>({});
    const [msg, setMsg] = useState("");
    const [, setTick] = useState(0);

    useEffect(() => {
        Promise.all([hydrateKvDb(), ensureSettingsStorageHydrated(), hydrateChatStorage()]).then(() => {
            // 旧版存在情侣空间里的胶囊并进「时间胶囊」
            for (const sp of load().filter(x => x.capsules?.length)) {
                addCapsules(sp.capsules!.map(k => ({ id: `couple-${sp.id}-${k.at}`, characterId: sp.id, createdAt: k.at, openAt: Date.parse(`${k.open}T00:00:00`), userLetter: k.mine, charLetter: k.ta ?? "（这封没有写成）" })));
                save({ ...sp, capsules: undefined });
            }
            setReady(true);
            const paired = readPair();
            if (initialPick && paired && paired !== initialPick) setMsg("你已经和别人配对了，要先解除才能换人。");
        }, () => setMsg("读取失败，请重新打开。"));
    }, [initialPick]);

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

    const go = (t: (typeof TABS)[number]) => { setConfirming(false); setZoom(""); setTab(t); setText(""); setImg(""); setMsg(""); };
    // 返回逐级退：子页 → 首页 → 桌面；配对页 → 选人 → 桌面
    const back = () => c ? (tab === "首页" ? onClose() : go("首页")) : target ? (setPick(""), setCode(""), setMsg("")) : onClose();
    // 解除空间：删掉这个角色的全部空间记录并解除配对
    const destroy = () => {
        if (!c || busy) return;
        writeCustomAppCollection(ID, "spaces", load().filter(x => x.id !== c.id) as unknown as Record<string, unknown>[]);
        setDrafts({}); setAnswers({}); setConfirming(false);
        setPair("");
        setMsg("情侣空间已解除，记录已清空。");
    };
    const missToday = s?.misses?.filter(m => ymd(new Date(m.at)) === ymd()) ?? [];
    // 回忆：把动态、打卡、默契、想念按时间排在一起
    const memories = s ? [
        ...s.posts.map(p => ({ day: ymd(new Date(p.at)), kind: p.by === "me" ? "我发了动态" : "TA 发了动态", text: p.text || "一张照片" })),
        ...s.checks.map(x => ({ day: x.date, kind: `打卡 · ${x.mood}`, text: x.reply })),
        ...s.quiz.filter(x => x.me).map(x => ({ day: x.date, kind: "默契问答", text: x.q })),
        ...(s.misses ?? []).map(m => ({ day: ymd(new Date(m.at)), kind: "想你了", text: m.reply })),
        ...loadCapsules().filter(k => k.characterId === s.id && k.reply).map(k => ({ day: ymd(new Date(k.openAt)), kind: "时间胶囊开启", text: k.reply! })),
    ].sort((a, b) => b.day.localeCompare(a.day)).slice(0, 60) : [];
    const next = s?.days.slice().sort((x, y) => until(x.date) - until(y.date))[0];

    // 连续打卡天数（今天没打就从昨天算起）
    const has = (n: number) => s!.checks.some(x => gap(x.date) === n);
    let streak = 0;
    if (s) for (let n = has(0) ? 0 : 1; has(n); n++) streak++;
    const keys = s ? Math.floor(s.checks.length / 3) - s.letters.length : 0;
    const checked = s?.checks.find(x => x.date === ymd());
    const todayQuiz = s?.quiz.find(x => x.date === ymd());
    const answered = s?.quiz.filter(x => x.me) ?? [];

    // 以下全部用应用「设置」页的组件和类名
    const who = (by: "me" | "ta") => by === "me" ? "我" : c!.name;
    const title = !c ? "情侣配对" : tab === "首页" ? "情侣空间" : tab === "设置" ? "空间设置" : tab;
    const section = (t: string) => <h3 className="settings-menu-section-title">{t}</h3>;
    const note = (t: string) => <p className="menu-group-desc">{t}</p>;
    const field = (label: string, control: React.ReactNode, key?: string) => <div className="menu-item" key={key ?? label}><div className="menu-label-group"><span className="menu-label">{label}</span></div>{control}</div>;
    const row = (label: string, onClick: () => void, desc?: string, disabled?: boolean, key?: string) => <button type="button" className="menu-item" key={key ?? label} disabled={disabled} onClick={onClick}>
        <div className="menu-label-group"><span className="menu-label">{label}</span>{desc && <span className="menu-desc">{desc}</span>}</div>
    </button>;
    const text_ = (label: string, desc?: string, key?: React.Key) => <div className="menu-item" key={key}><div className="menu-label-group"><span className="menu-label">{label}</span>{desc && <span className="menu-desc">{desc}</span>}</div></div>;
    const input = (value: string, onChange: (v: string) => void, placeholder: string, onEnter?: () => void) => <input className="ui-input" style={{ width: "100%" }} value={value} placeholder={placeholder} aria-label={placeholder} onChange={e => onChange(e.target.value)} onKeyDown={e => e.key === "Enter" && !e.nativeEvent.isComposing && onEnter?.()} />;

    const pairing = !c && ready && (target ? <>
        <div className="menu-group">
            <div className="menu-item"><Face src={target.avatar} name={target.name} /><div className="menu-label-group"><span className="menu-label">和 {target.name} 配对</span></div></div>
            <div className="menu-item">{input(code, v => setCode(v.replace(/\D/g, "").slice(0, 6)), "输入 6 位配对码")}<button type="button" className="ui-btn ui-btn-action" disabled={code.length < 6} onClick={bind}>绑定</button></div>
        </div>
        <div className="menu-group">{row("向 TA 要配对码", askCode)}{row("换一个人", () => { setPick(""); setCode(""); setMsg(""); })}</div>
    </> : <div className="menu-group">
        {chars.map(x => <button type="button" className="menu-item" key={x.id} onClick={() => setPick(x.id)}><Face src={x.avatar} name={x.name} /><div className="menu-label-group"><span className="menu-label">{x.name}</span></div></button>)}
        {note(chars.length ? "情侣空间只能绑定一个人。" : "还没有角色，请先创建一位。")}
    </div>);

    const groups: [string, readonly string[]][] = [...WISHES.map(([g, w]) => [g, w] as [string, readonly string[]]), ["我们自己加的", s?.wishes ?? []]];
    const allWishes = groups.flatMap(g => g[1]);
    const addWish = () => { const w = text.trim(); if (!c || !w) return; if (allWishes.includes(w)) return setMsg("清单里已经有这件事了。"); update(c.id, x => { x.wishes = [...(x.wishes ?? []), w]; }); setText(""); setMsg(""); };

    // 清单：从没做过的事里抽一件，邀请 TA
    const invite = () => {
        const todo = allWishes.filter(w => !s?.done?.includes(w));
        if (!todo.length) return setMsg("清单全部完成了，再添一件吧。");
        const wish = todo[Math.floor(Math.random() * todo.length)];
        ask(`用户从你们的心愿清单里抽到「${wish}」，想邀请你一起做。回应一两句。`, reply => update(c!.id, x => { x.invite = { wish, reply }; }));
    };
    const now = new Date();
    const monthDays = Array.from({ length: new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() }, (_, i) => ymd(new Date(now.getFullYear(), now.getMonth(), i + 1)));
    const firstPad = (new Date(now.getFullYear(), now.getMonth(), 1).getDay() + 6) % 7;

    const capsules = c ? loadCapsules().filter(k => k.characterId === c.id) : [];
    const dueCount = capsules.filter(k => !k.reply && k.openAt <= Date.now()).length;

    const page = c && s && <>
        {tab === "首页" && <>
            <div className="menu-group">
                <div className="menu-item"><Face src={c.avatar} name={c.name} /><div className="menu-label-group"><span className="menu-label">和{c.name}在一起 {gap(s.since) + 1} 天</span><span className="menu-desc">本周打卡 {week().filter(d => s.checks.some(x => x.date === ymd(d))).length} 天</span></div></div>
                {field("在一起的日期", <input type="date" className="ui-input" style={{ width: "auto" }} aria-label="在一起的日期" max={ymd()} value={s.since} onChange={e => e.target.value && update(c.id, x => { x.since = e.target.value; })} />)}
                {row("想你一下", () => ask("用户刚在情侣空间点了「想你一下」。以恋人身份回应一句。", reply => update(c.id, x => { x.misses = [{ at: Date.now(), reply }, ...(x.misses ?? [])].slice(0, 100); })), missToday[0] ? `今天 ${missToday.length} 次 · ${missToday[0].reply}` : undefined, busy)}
            </div>
            {section("今天")}
            <MenuGroup items={[
                { icon: CalendarCheck, label: "打卡", desc: checked ? "已完成" : "去完成", onClick: () => go("打卡") },
                { icon: BookHeart, label: "默契一问", desc: todayQuiz?.me ? "已完成" : "去完成", onClick: () => go("默契") },
            ]} />
            {section("我们的")}
            <MenuGroup items={[
                { icon: MessageCircle, label: "动态", desc: `${s.posts.length} 条`, onClick: () => go("动态") },
                { icon: Images, label: "相册", desc: `${s.posts.filter(p => p.img).length} 张照片`, onClick: () => go("相册") },
                { icon: ListChecks, label: "清单", desc: `完成 ${allWishes.filter(w => s.done?.includes(w)).length} / ${allWishes.length}`, onClick: () => go("清单") },
                { icon: CalendarHeart, label: "纪念日", desc: next ? (until(next.date) ? `${next.name} 还有 ${until(next.date)} 天` : `今天是${next.name}`) : "添加第一个", onClick: () => go("纪念日") },
                { icon: Mail, label: "时间胶囊", desc: dueCount ? `${dueCount} 个到期了，可以拆` : `${capsules.length} 个`, onClick: () => go("胶囊") },
                { icon: History, label: "回忆", desc: memories.length ? `最近 ${memories.length} 条` : "还是空的", onClick: () => go("回忆") },
                { icon: Settings, label: "空间设置", desc: "解除配对或空间", onClick: () => go("设置") },
            ]} />
        </>}

        {tab === "动态" && <>
            <div className="menu-group post">
                <textarea rows={2} value={text} onChange={e => setText(e.target.value)} placeholder={`想跟${c.name}说点什么`} aria-label="写动态" />
                {img && <div className="draft"><img src={img} alt="待发布的照片" /><button type="button" className="ui-link-btn" onClick={() => setImg("")}>移除</button></div>}
                <div className="tools">
                    <label className="tool"><ImagePlus size={18} />照片<input type="file" accept="image/*" hidden onChange={(e: ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) shrink(f).then(setImg, () => setMsg("这张图片读不了")); }} /></label>
                    <button type="button" className="tool" disabled={busy} onClick={() => ask("发一条你此刻想让对方看到的动态，写你正在做的事，80字内。", r => update(c.id, x => x.posts.unshift({ by: "ta", at: Date.now(), text: r, comments: [] })))}><Sparkles size={18} />看看 TA</button>
                    <button type="button" className="ui-btn ui-btn-action end" disabled={busy || (!text.trim() && !img)} onClick={publish}>发布</button>
                </div>
            </div>
            {!s.posts.length && note(`还没有动态，发第一条给 ${c.name} 吧。`)}
            {s.posts.map(p => <article className="menu-group post" key={p.at}>
                <div className="head">
                    <Face src={p.by === "me" ? undefined : c.avatar} name={who(p.by)} />
                    <div className="menu-label-group"><span className="menu-label">{who(p.by)}</span><span className="menu-desc">{new Date(p.at).toLocaleString("zh-CN", { month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span></div>
                    <button type="button" className="tool" aria-label="删除" onClick={() => window.confirm("删除这条动态？") && update(c.id, x => { x.posts = x.posts.filter(z => z.at !== p.at); })}><Trash2 size={16} /></button>
                </div>
                {p.text && <p className="body">{p.text}</p>}
                {p.img && <button type="button" className="shot" onClick={() => setZoom(p.img!)}><img src={p.img} alt="动态配图" /></button>}
                <div className="tools">
                    <button type="button" className="tool" aria-label="喜欢" aria-pressed={!!p.liked} onClick={() => update(c.id, x => { const y = x.posts.find(z => z.at === p.at); if (y) y.liked = !y.liked; })}><Heart size={18} fill={p.liked ? "currentColor" : "none"} />{p.liked ? "已喜欢" : "喜欢"}</button>
                    <span className="tool"><MessageCircle size={18} />{p.comments.length || "评论"}</span>
                </div>
                {p.comments.length > 0 && <div className="talk">{p.comments.map((m, i) => <p key={i}><b>{who(m.by)}</b>　{m.text}</p>)}</div>}
                <div className="reply">
                    <input value={drafts[p.at] ?? ""} placeholder="写评论" aria-label="写评论" onChange={e => setDrafts(d => ({ ...d, [p.at]: e.target.value }))} onKeyDown={e => e.key === "Enter" && !e.nativeEvent.isComposing && comment(p)} />
                    <button type="button" className="tool" aria-label="发送评论" disabled={busy || !drafts[p.at]?.trim()} onClick={() => comment(p)}><ArrowUp size={18} /></button>
                </div>
            </article>)}
        </>}

        {tab === "相册" && (s.posts.some(p => p.img)
            ? <div className="menu-group"><div className="album">{s.posts.filter(p => p.img).map(p => <button type="button" key={p.at} onClick={() => setZoom(p.img!)}><img src={p.img} alt={p.text || "照片"} /></button>)}</div></div>
            : note("在动态里发照片，就会收进这里。"))}

        {tab === "打卡" && <>
            <div className="menu-group post">
                <span className="menu-label">{now.getMonth() + 1} 月 · 打卡 {monthDays.filter(d => s.checks.some(x => x.date === d)).length} 天</span>
                <div className="month">
                    {[..."一二三四五六日"].map(w => <small key={w}>{w}</small>)}
                    {Array.from({ length: firstPad }, (_, i) => <span key={`p${i}`} />)}
                    {monthDays.map(d => <span key={d} data-on={s.checks.some(x => x.date === d) || undefined} data-today={d === ymd() || undefined}>{Number(d.slice(8))}</span>)}
                </div>
            </div>
            <div className="menu-group">
                {checked ? text_(`今天：${checked.mood}`, checked.reply) : MOODS.map(m => row(m, () => ask(`用户今天打卡，心情是「${m}」。回应一两句。`, reply => update(c.id, x => { x.checks.unshift({ date: ymd(), mood: m, reply }); })), undefined, busy))}
                {note(`连续 ${streak} 天，累计 ${s.checks.length} 天。每累计 3 天得一把钥匙。`)}
            </div>
            <div className="menu-group">{row("用钥匙拆信", () => ask("写一封平时不好意思当面说的密信，引用你们真实的经历，不编造，200字内。", r => update(c.id, x => { x.letters.unshift(r); })), `剩 ${Math.max(0, keys)} 把`, busy || keys < 1)}
                {s.letters.map((l, i) => <div className="menu-item" key={i}><span className="menu-desc">{l}</span></div>)}
            </div>
            {s.checks.some(x => x.date !== ymd()) && <>{section("最近心情")}<div className="menu-group">{s.checks.filter(x => x.date !== ymd()).slice(0, 7).map(x => field(x.mood, <span className="menu-desc">{x.date}</span>, x.date))}</div></>}
        </>}

        {tab === "默契" && <>
            {!todayQuiz && <div className="menu-group">{row("抽今天的题", () => ask(`出一道了解彼此的情侣问题，别和这些重复：${s.quiz.slice(0, 20).map(x => x.q).join("；")}。然后给出你自己的答案。格式固定为两行：第一行问题，第二行起是答案。`, r => {
                const [q, ...rest] = r.split("\n").filter(Boolean);
                if (!rest.length) return setMsg("题目格式不对，请再抽一次。");
                update(c.id, x => { x.quiz.unshift({ date: ymd(), q, ta: rest.join("\n") }); });
            }), undefined, busy)}</div>}
            {note(`TA 先答好封起来，你答完才揭晓。已答 ${answered.length} 题。`)}
            {s.quiz.map(x => <div className="menu-group" key={x.date}>
                {text_(x.q, x.date)}
                {x.me ? <>{text_("我", x.me)}{text_(c.name, x.ta)}</> : <div className="menu-item">
                    {input(answers[x.date] ?? "", v => setAnswers(a => ({ ...a, [x.date]: v })), "你的答案")}
                    <button type="button" className="ui-btn ui-btn-action" onClick={() => { const mine = answers[x.date]?.trim(); if (mine) update(c.id, y => { const z = y.quiz.find(q => q.date === x.date); if (z) z.me = mine; }); }}>揭晓</button>
                </div>}
            </div>)}
        </>}

        {tab === "清单" && (() => {
            const finished = allWishes.filter(w => s.done?.includes(w)).length;
            return <>
                <div className="menu-group post">
                    <div className="count"><b>{finished}</b><span className="menu-desc">/ {allWishes.length} 件一起完成</span></div>
                    <progress max={allWishes.length} value={finished} />
                    <div className="reply">
                        <input value={text} maxLength={30} placeholder="还想一起做什么" aria-label="添加心愿" onChange={e => setText(e.target.value)} onKeyDown={e => e.key === "Enter" && !e.nativeEvent.isComposing && addWish()} />
                        <button type="button" className="tool" aria-label="添加" disabled={!text.trim()} onClick={addWish}><Plus size={20} /></button>
                    </div>
                </div>
                <div className="menu-group">
                    {row("抽一件，邀请 TA", invite, s.invite ? `上次抽到：${s.invite.wish}` : "从还没做过的事里随机挑", busy)}
                    {s.invite && <p className="menu-group-desc">{c.name}：{s.invite.reply}</p>}
                </div>
                {groups.filter(g => g[1].length).map(([group, items]) => <Fragment key={group}>
                    {section(`${group}　${items.filter(w => s.done?.includes(w)).length}/${items.length}`)}
                    <div className="menu-group">{items.map(w => {
                        const on = !!s.done?.includes(w);
                        return <div className="menu-item wish" key={w}>
                            <button type="button" role="checkbox" aria-checked={on} onClick={() => update(c.id, x => { x.done = on ? (x.done ?? []).filter(d => d !== w) : [...(x.done ?? []), w]; })}>{on ? <CircleCheck size={20} /> : <Circle size={20} />}<span className="menu-label">{w}</span></button>
                            {s.wishes?.includes(w) && <button type="button" className="tool" aria-label={`删除${w}`} onClick={() => update(c.id, x => { x.wishes = x.wishes?.filter(v => v !== w); x.done = x.done?.filter(v => v !== w); })}><Trash2 size={16} /></button>}
                        </div>;
                    })}</div>
                </Fragment>)}
            </>;
        })()}

        {tab === "纪念日" && <>
            <div className="menu-group">
                <div className="menu-item">{input(text, setText, "纪念日名称")}</div>
                <div className="menu-item"><input type="date" className="ui-input" aria-label="纪念日日期" value={date} onChange={e => setDate(e.target.value)} /><button type="button" className="ui-btn ui-btn-action" onClick={() => { if (!text.trim() || !date) return; update(c.id, x => { x.days.push({ name: text.trim(), date }); }); setText(""); }}>添加</button></div>
            </div>
            <div className="menu-group">
                {text_(milestone(gap(s.since) + 1).name, `还有 ${milestone(gap(s.since) + 1).left} 天`)}
                {s.days.map((d, i) => ({ d, i })).sort((a, b) => until(a.d.date) - until(b.d.date)).map(({ d, i }) => <div className="menu-item" key={i}>
                    <div className="menu-label-group"><span className="menu-label">{d.name}</span><span className="menu-desc">{d.date} · {until(d.date) ? `还有 ${until(d.date)} 天` : "就是今天"}</span></div>
                    <button type="button" className="ui-link-btn" onClick={() => update(c.id, x => { x.days.splice(i, 1); })}>删除</button>
                </div>)}
            </div>
        </>}

        {tab === "回忆" && (memories.length
            ? <div className="menu-group">{memories.map((m, i) => text_(m.text, `${m.day}　${m.kind}`, i))}</div>
            : note("发动态、打卡或点「想你一下」，都会记在这里。"))}

        {tab === "设置" && <>
            <MenuGroup desc="解除配对会保留记录，重新绑定后还在。" items={[{ icon: Unlink, label: "解除配对", desc: `当前对象：${c.name}`, onClick: busy ? undefined : () => setPair("") }]} />
            <MenuGroup desc="解除空间会删除全部记录，无法恢复。聊天记录不受影响。" items={[{ icon: HeartOff, iconColor: "var(--c-danger, #e5484d)", label: "解除空间", desc: "删除动态、照片、打卡等记录", onClick: busy ? undefined : () => setConfirming(true) }]} />
        </>}
    </>;

    // 时间胶囊和「手记」里是同一个页面、同一份数据
    if (c && tab === "胶囊") return (
        <div className="couple">
            <TimeCapsuleApp only={c.id} onBack={() => go("首页")} onNotice={setMsg} />
            {msg && <button type="button" className="toast" onClick={() => setMsg("")}>{msg}</button>}
        </div>
    );

    return (
        <div className="couple">
            <PageShell title={title} onBack={back}>
                <div className="page-menu">
                    {msg && <p className="menu-group-desc" aria-live="polite">{msg}</p>}
                    {pairing}
                    {page}
                </div>
            </PageShell>
            {zoom && <button type="button" className="zoom" aria-label="关闭大图" onClick={() => setZoom("")}><img src={zoom} alt="大图" /></button>}
            {c && confirming && <ConfirmDialog variant="danger" icon={HeartOff} title={`解除和${c.name}的情侣空间？`} message="动态、照片、打卡、密信、默契、清单和纪念日都会删除，无法恢复。时间胶囊保留在「手记」里。" confirmLabel="解除并删除" onConfirm={destroy} onCancel={() => setConfirming(false)} />}
        </div>
    );
}
