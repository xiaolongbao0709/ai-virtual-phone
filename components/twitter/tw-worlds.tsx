"use client";

import { useEffect, useState } from "react";
import { Check, Moon, Pencil, Plus, Sun, Trash2 } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { createWorld, deleteWorld, renameWorld, TwitterError, validateHandle } from "@/lib/twitter-service";
import { listWorlds, worldStats } from "@/lib/twitter-queries";
import type { TwWorld } from "@/lib/twitter-types";
import { ConfirmSheet, Empty, LoadError, PageHeader, SheetItem, Skeleton, TwMark, useLive, useTw } from "./tw-ui";

async function suggestHandle(name: string, fallback: string): Promise<string> {
    let base = name;
    if (/[^\x00-\x7F]/.test(name)) {
        try { const { pinyin } = await import("pinyin-pro"); base = pinyin(name, { toneType: "none", type: "array" }).join(""); } catch { base = ""; }
    }
    const clean = base.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 16);
    return clean.length >= 3 ? clean : `${clean}${fallback}`.slice(0, 20);
}

type Fields = { name: string; handle: string };

/** 创建世界。首次进入时独立显示，之后从世界管理里打开 */
export function CreateWorldForm({ first, onCancel, onExit, onCreated }: { first?: boolean; onCancel?: () => void; onExit: () => void; onCreated: (world: TwWorld) => void }) {
    const [characters, setCharacters] = useState<Character[] | null>(null);
    const [picked, setPicked] = useState<Character | null>(null);
    const [worldName, setWorldName] = useState("");
    const [user, setUser] = useState<Fields>({ name: "", handle: "" });
    const [char, setChar] = useState<Fields>({ name: "", handle: "" });
    const [couple, setCouple] = useState<Fields>({ name: "", handle: "" });
    const [avatar, setAvatar] = useState<string>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => { setCharacters(loadCharacters()); }, []);

    async function choose(c: Character) {
        const identity = resolveUserIdentity(c.id);
        const me = identity?.name?.trim() || "我";
        const [uh, ch] = await Promise.all([suggestHandle(me, "user"), suggestHandle(c.name, "char")]);
        setPicked(c); setError("");
        setAvatar(identity?.avatarUrl);
        setWorldName(`${me} × ${c.name}`.slice(0, 30));
        setUser({ name: me, handle: uh });
        setChar({ name: c.name, handle: ch === uh ? `${ch.slice(0, 18)}_2` : ch });
        setCouple({ name: `${me} & ${c.name}`.slice(0, 50), handle: `${uh.slice(0, 9)}_${ch.slice(0, 9)}` });
    }
    async function submit() {
        if (!picked || busy) return;
        setBusy(true); setError("");
        try {
            onCreated(await createWorld({
                name: worldName, characterId: picked.id,
                user: { ...user, avatarUrl: avatar }, char: { ...char, avatarUrl: picked.avatar ?? undefined }, couple,
            }));
        } catch (e) {
            if (!(e instanceof TwitterError)) console.error("[Twitter] create world failed", e);
            setError(e instanceof TwitterError ? e.message : "创建失败，请重试");
            setBusy(false);
        }
    }
    const card = (title: string, note: string, value: Fields, set: (f: Fields) => void) => {
        const problem = value.handle ? validateHandle(value.handle) : null;
        return (
            <fieldset className="tw-account-card">
                <legend>{title}</legend><p>{note}</p>
                <label>昵称<input value={value.name} maxLength={50} onChange={e => set({ ...value, name: e.target.value })} /></label>
                <label>用户名<input value={value.handle} maxLength={20} autoCapitalize="off" autoCorrect="off" spellCheck={false} aria-invalid={Boolean(problem)} onChange={e => set({ ...value, handle: e.target.value })} />{problem && <small className="is-error">{problem}</small>}</label>
            </fieldset>
        );
    };
    return (
        <>
            {first ? <header className="tw-header"><span className="tw-brand"><TwMark />Twitter</span><button type="button" className="tw-btn is-text" onClick={onExit}>回到桌面</button></header> : <PageHeader title="创建世界" onBack={onCancel} />}
            {first && <div className="tw-welcome"><h2>一个只属于你们的互联网</h2><p>选一位角色，开一个新世界。你有你的账号，TA 有 TA 的账号，还有一个账号由你们共同经营。</p></div>}
            <div className="tw-form">
                <h3>和谁一起？</h3>
                {characters === null ? <Skeleton rows={2} /> : !characters.length
                    ? <Empty title="还没有角色" text="先到桌面的「角色」里创建一位，再回来开始。" action={<button type="button" className="tw-btn" onClick={onExit}>回到桌面</button>} />
                    : <div className="tw-char-picker" role="radiogroup" aria-label="选择角色">{characters.map(c => (
                        <button type="button" key={c.id} role="radio" aria-checked={picked?.id === c.id} onClick={() => void choose(c)}>
                            <span className="tw-avatar" style={{ width: 56, height: 56, fontSize: 23 }}>{c.avatar ? <img src={c.avatar} alt="" /> : <span>{Array.from(c.name)[0]}</span>}</span>{c.name}
                        </button>
                    ))}</div>}
                {picked && <>
                    <label>世界名称<input value={worldName} maxLength={30} onChange={e => setWorldName(e.target.value)} /></label>
                    {card("你的账号", "由你自己使用，资料随时能改。", user, setUser)}
                    {card(`${picked.name} 的账号`, "由 TA 自己经营，你可以关注和互动，但不能替 TA 发言。", char, setChar)}
                    {card("情侣共同账号", "你们都能用它发推，每条都会标明是谁写的。", couple, setCouple)}
                    <p className="tw-hint is-flush">创建后，你和 {picked.name} 会互相关注，并一起关注情侣账号。</p>
                    {error && <p className="tw-form-error" role="alert">{error}</p>}
                    <button type="button" className="tw-btn is-wide" disabled={busy} onClick={() => void submit()}>{busy ? "正在创建" : "创建世界"}</button>
                </>}
            </div>
        </>
    );
}

export function WorldSheet() {
    const { world, switchWorld, closeSheet, push } = useTw();
    const { data } = useLive(listWorlds, []);
    return (
        <>
            <h2 className="tw-sheet-title">切换世界</h2>
            {data?.map(w => <SheetItem key={w.id} icon={w.id === world.id ? <Check size={20} /> : <span className="tw-gap" />} onClick={() => { closeSheet(); if (w.id !== world.id) switchWorld(w.id); }}>{w.name}</SheetItem>)}
            <SheetItem icon={<Plus size={20} />} onClick={() => { closeSheet(); push({ page: "create" }); }}>创建新世界</SheetItem>
        </>
    );
}

function RenameSheet({ world }: { world: TwWorld }) {
    const { run, closeSheet } = useTw();
    const [name, setName] = useState(world.name);
    return (
        <div className="tw-form">
            <label>世界名称<input autoFocus value={name} maxLength={30} onChange={e => setName(e.target.value)} /></label>
            <button type="button" className="tw-btn is-wide" disabled={!name.trim()} onClick={() => { closeSheet(); void run(() => renameWorld(world.id, name), "已改名"); }}>保存</button>
        </div>
    );
}

export function WorldsPage({ onDeleted }: { onDeleted: (id: string) => void }) {
    const { world, back, push, switchWorld, openSheet, run } = useTw();
    const { data, error, retry } = useLive(async () => Promise.all((await listWorlds()).map(async w => ({ world: w, stats: await worldStats(w.id) }))), []);
    return (
        <>
            <PageHeader title="世界" sub="每个世界的账号、推文和关系互不相通" onBack={back} right={<button type="button" className="tw-icon-btn" aria-label="创建世界" onClick={() => push({ page: "create" })}><Plus size={22} /></button>} />
            {error ? <LoadError retry={retry} /> : !data ? <Skeleton rows={2} /> : data.map(({ world: w, stats }) => (
                <section className="tw-world" key={w.id}>
                    <h2>{w.name}{w.id === world.id && <span>当前</span>}</h2>
                    <p>{stats.accounts} 个账号，{stats.posts} 条推文，{stats.likes + stats.reposts} 次互动，创建于 {new Date(w.createdAt).toLocaleDateString("zh-CN")}</p>
                    <div className="tw-inline">
                        {w.id !== world.id && <button type="button" className="tw-btn is-small" onClick={() => switchWorld(w.id)}>进入</button>}
                        <button type="button" className="tw-btn is-ghost is-small" onClick={() => openSheet(<RenameSheet world={w} />)}><Pencil size={14} />改名</button>
                        <button type="button" className="tw-btn is-ghost is-small" onClick={() => openSheet(<ConfirmSheet title={`删除“${w.name}”？`} text={`其中的 ${stats.accounts} 个账号、${stats.posts} 条推文和全部关系会永久删除。角色卡不受影响。`} action="永久删除" onConfirm={() => void run(() => deleteWorld(w.id), "世界已删除").then(ok => { if (ok) onDeleted(w.id); })} />)}><Trash2 size={14} />删除</button>
                    </div>
                </section>
            ))}
        </>
    );
}

export function SettingsPage() {
    const { accounts, viewer, theme, setTheme, push, back, world } = useTw();
    const row = (title: string, hint: string, go: () => void) => <button type="button" className="tw-setting" onClick={go}><span><b>{title}</b><small>{hint}</small></span></button>;
    return (
        <>
            <PageHeader title="设置" onBack={back} />
            <h2 className="tw-section">外观</h2>
            <div className="tw-theme" role="radiogroup" aria-label="外观">
                <button type="button" role="radio" aria-checked={theme === "dark"} onClick={() => setTheme("dark")}><Moon size={18} />深色</button>
                <button type="button" role="radio" aria-checked={theme === "light"} onClick={() => setTheme("light")}><Sun size={18} />浅色</button>
            </div>
            <h2 className="tw-section">账号</h2>
            {row("个人账号", `@${accounts.user.handle}`, () => push({ page: "edit", id: accounts.user.id }))}
            {row("情侣账号", `@${accounts.couple.handle}`, () => push({ page: "edit", id: accounts.couple.id }))}
            <h2 className="tw-section">隐私</h2>
            {row("已静音的账号", `@${viewer.handle} 静音的人`, () => push({ page: "people", kind: "mutes", id: viewer.id }))}
            {row("已屏蔽的账号", `@${accounts.user.handle} 屏蔽的人`, () => push({ page: "people", kind: "blocks", id: accounts.user.id }))}
            <h2 className="tw-section">世界与数据</h2>
            {row("AI 行为", "自动活动、每日调用次数、NPC 人数", () => push({ page: "ai" }))}
            {row("世界里的人", "NPC 的资料、关系和记忆", () => push({ page: "npcs" }))}
            {row("世界管理", `当前：${world.name}`, () => push({ page: "worlds" }))}
            <p className="tw-hint">推文、图片和关系都保存在这台设备上，会跟随 Float 的数据备份一起导出和恢复，归在「社交内容」里。</p>
        </>
    );
}
