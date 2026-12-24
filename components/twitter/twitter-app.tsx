"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BarChart3, Globe, Bell, List, Mail, Moon, Sun, Bookmark, Contact, FileText, Globe2, Home, PenLine, Search, Settings, User, UsersRound } from "lucide-react";
import { hydrateKvDb, kvGet, kvSet } from "@/lib/kv-db";
import { TwitterError } from "@/lib/twitter-service";
import { setTwitterForeground } from "@/lib/twitter-agent-service";
import { listWorlds, worldAccounts } from "@/lib/twitter-queries";
import type { TwWorld } from "@/lib/twitter-types";
import { Avatar, LoadError, Sheet, Skeleton, TwContext, TwMark, useLive, type ComposeOptions, type TwContextValue, type TwRoute, type TwTheme } from "./tw-ui";
import { BookmarksPage, DraftsPage, EditProfilePage, ExplorePage, HomePage, PeoplePage, ProfilePage, SearchPage, ThreadPage } from "./tw-pages";
import { CommunityPage } from "./tw-community";
import { ChatPage, MessagesPage, NotificationsPage } from "./tw-inbox";
import { DailyPage, SubmissionsPage } from "./tw-daily";
import { AiModelPage } from "./tw-ai";
import { AgentPage, AiPage, NpcsPage } from "./tw-agents";
import { ListPage, ListsPage } from "./tw-lists";
import { EventsPage } from "./tw-events";
import { StatsPage } from "./tw-stats";
import { LorePage } from "./tw-lore";
import { Aside } from "./tw-aside";
import { Composer } from "./tw-composer";
import { CreateWorldForm, SettingsPage, WorldSheet, WorldsPage } from "./tw-worlds";

const UI_KEY = "ai_phone_twitter_ui_v1";
type UiPrefs = { theme: TwTheme; worldId?: string; coupleActive?: Record<string, boolean> };
const readPrefs = (): UiPrefs => { try { return { theme: "dark", ...JSON.parse(kvGet(UI_KEY) || "{}") }; } catch { return { theme: "dark" }; } };

export function TwitterApp({ onClose }: { onClose: () => void }) {
    const [prefs, setPrefs] = useState<UiPrefs | null>(null);
    const { data: worlds, error, retry } = useLive(listWorlds, []);
    useEffect(() => { void hydrateKvDb().finally(() => setPrefs(readPrefs())); }, []);
    useEffect(() => { setTwitterForeground(true); return () => setTwitterForeground(false); }, []);
    const update = useCallback((patch: Partial<UiPrefs>) => setPrefs(prev => {
        const next = { ...(prev ?? readPrefs()), ...patch };
        kvSet(UI_KEY, JSON.stringify(next));
        return next;
    }), []);

    const world = worlds?.find(w => w.id === prefs?.worldId) ?? worlds?.[0];
    return (
        <div className="tw-app" data-theme={prefs?.theme ?? "dark"}>
            {error ? <div className="tw-layer"><LoadError retry={retry} /></div>
                : !worlds || !prefs ? <div className="tw-layer"><header className="tw-header" /><Skeleton /></div>
                : !world ? <div className="tw-layer"><CreateWorldForm first onExit={onClose} onCreated={w => update({ worldId: w.id })} /></div>
                : <WorldShell key={world.id} world={world} prefs={prefs} update={update} onClose={onClose} />}
        </div>
    );
}

type Tab = "home" | "explore" | "notifications" | "messages";
const TABS: [Tab, string, typeof Home][] = [["home", "首页", Home], ["explore", "探索", Search], ["notifications", "通知", Bell], ["messages", "私信", Mail]];

function WorldShell({ world, prefs, update, onClose }: { world: TwWorld; prefs: UiPrefs; update: (patch: Partial<UiPrefs>) => void; onClose: () => void }) {
    const { data: accounts, error, retry } = useLive(() => worldAccounts(world), [world.id]);
    const [tab, setTab] = useState<Tab>("home");
    const [visited, setVisited] = useState<Tab[]>(["home"]);
    const [stack, setStack] = useState<{ key: number; route: TwRoute }[]>([]);
    const [composer, setComposer] = useState<{ key: number; options: ComposeOptions } | null>(null);
    const [sheet, setSheet] = useState<ReactNode>(null);
    const [drawer, setDrawer] = useState(false);
    const [notice, setNotice] = useState("");
    const seq = useRef(0);
    const layers = useRef<Partial<Record<Tab, HTMLDivElement | null>>>({});

    useEffect(() => {
        if (!notice) return;
        const timer = setTimeout(() => setNotice(""), 2600);
        return () => clearTimeout(timer);
    }, [notice]);

    const run = useCallback(async (action: () => Promise<unknown>, done?: string) => {
        try { await action(); if (done) setNotice(done); return true; }
        catch (e) {
            if (e instanceof TwitterError) setNotice(e.message);
            else { console.error("[Twitter]", e); setNotice((e as Error)?.name === "QuotaExceededError" ? "设备存储空间不足，内容没有保存" : "操作没有完成，请重试"); }
            return false;
        }
    }, []);

    const coupleActive = Boolean(prefs.coupleActive?.[world.id]);
    const ctx = useMemo<TwContextValue | null>(() => accounts ? {
        world, accounts, viewer: coupleActive ? accounts.couple : accounts.user,
        setViewer: id => update({ coupleActive: { ...prefs.coupleActive, [world.id]: id === accounts.couple.id } }),
        theme: prefs.theme, setTheme: theme => update({ theme }), switchWorld: worldId => update({ worldId }),
        push: route => setStack(s => [...s, { key: ++seq.current, route }]),
        back: () => setStack(s => s.slice(0, -1)),
        exit: onClose,
        compose: (options = {}) => setComposer({ key: ++seq.current, options }),
        openSheet: node => { setNotice(""); setSheet(node); }, closeSheet: () => setSheet(null), toast: setNotice, run,
    } : null, [world, accounts, coupleActive, prefs, update, onClose, run]);

    if (error || accounts === null) return <div className="tw-layer"><LoadError retry={retry} /></div>;
    if (!ctx) return <div className="tw-layer"><header className="tw-header" /><Skeleton /></div>;

    const openTab = (next: Tab) => {
        if (next === tab) layers.current[next]?.scrollTo({ top: 0, behavior: "smooth" });
        setTab(next);
        setVisited(v => v.includes(next) ? v : [...v, next]);
    };
    const go = (route: TwRoute) => { setDrawer(false); ctx.push(route); };

    const renderRoute = (route: TwRoute) => {
        switch (route.page) {
            case "thread": return <ThreadPage id={route.id} />;
            case "profile": return <ProfilePage id={route.id} />;
            case "people": return <PeoplePage kind={route.kind} id={route.id} />;
            case "community": return <CommunityPage id={route.id} />;
            case "notifications": return <NotificationsPage />;
            case "messages": return <MessagesPage />;
            case "chat": return <ChatPage id={route.id} />;
            case "daily": return <DailyPage />;
            case "submissions": return <SubmissionsPage />;
            case "lore": return <LorePage />;
            case "stats": return <StatsPage />;
            case "events": return <EventsPage />;
            case "lists": return <ListsPage />;
            case "list": return <ListPage id={route.id} />;
            case "model": return <AiModelPage />;
            case "search": return <SearchPage q={route.q} />;
            case "edit": return <EditProfilePage id={route.id} />;
            case "agent": return <AgentPage id={route.id} />;
            case "ai": return <AiPage />;
            case "npcs": return <NpcsPage />;
            case "bookmarks": return <BookmarksPage />;
            case "drafts": return <DraftsPage />;
            case "worlds": return <WorldsPage onDeleted={id => { if (id === world.id) update({ worldId: undefined }); }} />;
            case "create": return <CreateWorldForm onCancel={ctx.back} onExit={onClose} onCreated={w => update({ worldId: w.id })} />;
            case "settings": return <SettingsPage />;
        }
    };

    return (
        <TwContext.Provider value={ctx}>
            <div className="tw-root" inert={Boolean(composer || drawer || sheet)}>
                {visited.map(id => (
                    <div key={id} className="tw-layer has-nav" hidden={id !== tab || undefined} inert={stack.length > 0} ref={el => { layers.current[id] = el; }}>
                        {id === "home" && <HomePage onMenu={() => setDrawer(true)} onWorlds={() => setSheet(<WorldSheet />)} />}
                        {id === "explore" && <ExplorePage />}
                        {id === "notifications" && <NotificationsPage root />}
                        {id === "messages" && <MessagesPage root />}
                    </div>
                ))}
                <nav className="tw-rail" aria-label="侧边导航">
                    <TwMark size={30} />
                    {TABS.map(([id, label, Icon]) => <button type="button" key={id} aria-current={id === tab ? "page" : undefined} onClick={() => { setStack([]); openTab(id); }}><Icon size={26} strokeWidth={id === tab ? 2.5 : 1.8} /><span>{label}</span></button>)}
                    <button type="button" onClick={() => setDrawer(true)}><Settings size={26} /><span>更多</span></button>
                    <button type="button" className="tw-post-btn" onClick={() => ctx.compose()}><PenLine size={22} /><span>发帖</span></button>
                </nav>
                <Aside />
                <button type="button" className="tw-fab" aria-label="发推" onClick={() => ctx.compose()}><PenLine size={23} /></button>
                <nav className="tw-nav" aria-label="主导航">
                    {TABS.map(([id, label, Icon]) => <button type="button" key={id} aria-current={id === tab ? "page" : undefined} onClick={() => { setStack([]); openTab(id); }}><Icon size={23} strokeWidth={id === tab ? 2.5 : 1.8} /><span>{label}</span></button>)}
                </nav>
                {stack.map((entry, i) => <div key={entry.key} className="tw-layer is-pushed" inert={i < stack.length - 1}>{renderRoute(entry.route)}</div>)}
            </div>

            {composer && <div className="tw-root" inert={Boolean(sheet)}><Composer key={composer.key} options={composer.options} onClose={() => setComposer(null)} /></div>}

            {drawer && (
                <div className="tw-scrim is-drawer" onClick={() => setDrawer(false)}>
                    <aside className="tw-drawer" role="dialog" aria-modal="true" aria-label="菜单" onClick={e => e.stopPropagation()}>
                        <p className="tw-brand"><TwMark />Twitter<button type="button" className="tw-icon-btn tw-theme" aria-label={ctx.theme === "dark" ? "切换到日间模式" : "切换到夜间模式"} onClick={() => ctx.setTheme(ctx.theme === "dark" ? "light" : "dark")}>{ctx.theme === "dark" ? <Sun size={21} /> : <Moon size={21} />}</button></p>
                        <h2>使用的账号</h2>
                        <div role="radiogroup" aria-label="使用的账号">
                            {[ctx.accounts.user, ctx.accounts.couple].map(a => (
                                <button type="button" key={a.id} className="tw-switch" role="radio" aria-checked={a.id === ctx.viewer.id} onClick={() => ctx.setViewer(a.id)}><Avatar account={a} size={38} /><span><b>{a.name}</b><small>@{a.handle}</small></span></button>
                            ))}
                        </div>
                        <hr />
                        <button type="button" onClick={() => go({ page: "profile", id: ctx.accounts.char.id })}><Avatar account={ctx.accounts.char} size={22} />{ctx.accounts.char.name} 的主页</button>
                        <button type="button" onClick={() => go({ page: "profile", id: ctx.accounts.user.id })}><User size={22} />个人资料</button>
                        <button type="button" onClick={() => go({ page: "profile", id: ctx.accounts.couple.id })}><UsersRound size={22} />情侣主页</button>
                        <button type="button" onClick={() => go({ page: "npcs" })}><Contact size={21} />世界里的人</button>
                        <button type="button" onClick={() => go({ page: "lore" })}><Globe size={21} />世界观</button>
                        <button type="button" onClick={() => go({ page: "stats" })}><BarChart3 size={21} />账号数据</button>
                        <button type="button" onClick={() => go({ page: "lists" })}><List size={21} />列表</button>
                        <button type="button" onClick={() => go({ page: "bookmarks" })}><Bookmark size={21} />收藏</button>
                        <button type="button" onClick={() => go({ page: "drafts" })}><FileText size={21} />草稿</button>
                        <button type="button" onClick={() => go({ page: "worlds" })}><Globe2 size={21} />世界</button>
                        <button type="button" onClick={() => go({ page: "settings" })}><Settings size={21} />设置</button>
                    </aside>
                </div>
            )}
            {sheet && <Sheet label="操作" onClose={() => setSheet(null)}>{sheet}</Sheet>}
            {notice && <div className="tw-toast" role="status">{notice}</div>}
        </TwContext.Provider>
    );
}
