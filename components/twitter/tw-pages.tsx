"use client";

import { WorldNews } from "./tw-world-news";

import { useState } from "react";
import { Camera, ChevronDown, IdCard, MoreHorizontal, Search, Trash2, X } from "lucide-react";
import { AS_USER, deleteDraft, setFollow, updateProfile } from "@/lib/twitter-service";
import {
    loadAlbum, loadBookmarks, loadDrafts, loadFeed, loadPeople, loadProfile, loadProfileFeed, loadThread, loadTrends, searchWorld, suggestAccounts,
    type FeedTab, type PeopleKind, type PersonRow, type ProfileTab,
} from "@/lib/twitter-queries";
import type { TwAccount, TwMedia } from "@/lib/twitter-types";
import { Feed, GonePost, PostCard, PostText, RelationItems } from "./tw-post";
import { Avatar, count, cropToDataUrl, Empty, Lightbox, LoadError, MediaView, PageHeader, SheetItem, shortTime, Skeleton, Tabs, useLive, useTw } from "./tw-ui";
import { RefreshBar } from "./tw-lore";
import { runBuzz } from "./tw-buzz";
import { twitterDb } from "@/lib/twitter-db";
import { trendHistory } from "@/lib/twitter-world";

export function FollowButton({ row }: { row: Pick<PersonRow, "account" | "isFollowing" | "followsViewer"> }) {
    const { viewer, run } = useTw();
    if (row.account.id === viewer.id) return null;
    return (
        <button type="button" className={`tw-btn is-small${row.isFollowing ? " is-ghost" : ""}`} aria-pressed={row.isFollowing}
            onClick={e => { e.stopPropagation(); void run(() => setFollow(AS_USER, viewer.id, row.account.id, !row.isFollowing)); }}>
            {row.isFollowing ? "正在关注" : row.followsViewer ? "回关" : "关注"}
        </button>
    );
}

export function PersonLine({ row, action = true }: { row: PersonRow; action?: boolean }) {
    const { push } = useTw();
    return (
        <div className="tw-person">
            <button type="button" onClick={() => push({ page: "profile", id: row.account.id })}>
                <Avatar account={row.account} />
                <span><b>{row.account.name}</b><small>@{row.account.handle}{row.followsViewer ? "，关注了你" : ""}</small>{row.account.bio && <em>{row.account.bio}</em>}</span>
            </button>
            {action && <FollowButton row={row} />}
        </div>
    );
}

// ── 首页 ──

export function HomePage({ onMenu, onWorlds }: { onMenu: () => void; onWorlds: () => void }) {
    const { world, viewer, exit, compose, accounts } = useTw();
    const [tab, setTab] = useState<FeedTab>("following");
    const empty = {
        following: <Empty title="时间线还很安静" text="这里会显示你和你关注的人发布的推文。先写下这个世界的第一条吧。" action={<button type="button" className="tw-btn" onClick={() => compose()}>写第一条</button>} />,
        foryou: <Empty title="还没有可以推荐的内容" text="推荐按真实的点赞、回复和转发排序，有人发推后就会出现。" />,
        couple: <Empty title="情侣账号还没发过推文" text={`用 @${accounts.couple.handle} 发布，你们俩都会署名。`} action={<button type="button" className="tw-btn" onClick={() => compose()}>写一条</button>} />,
    };
    return (
        <>
            <header className="tw-header">
                <button type="button" className="tw-avatar-btn" aria-label="打开菜单" onClick={onMenu}><Avatar account={viewer} size={32} /></button>
                <button type="button" className="tw-world-switch" onClick={onWorlds}><b>{world.name}</b><ChevronDown size={16} /></button>
                <button type="button" className="tw-icon-btn" aria-label="关闭 Twitter，回到桌面" onClick={exit}><X size={21} /></button>
            </header>
            <WorldNews />
            <Tabs<FeedTab> items={[["following", "关注"], ["foryou", "推荐"], ["couple", "情侣"]]} value={tab} onChange={setTab} />
            <RefreshBar />
            <Feed key={`${tab}:${viewer.id}`} load={limit => loadFeed(world, viewer.id, tab, limit)} deps={[world.id, viewer.id, tab]} empty={empty[tab]} />
        </>
    );
}

// ── 探索 ──

export function SearchBar({ initial, onSearch, autoFocus }: { initial?: string; onSearch: (q: string) => void; autoFocus?: boolean }) {
    const [q, setQ] = useState(initial ?? "");
    return (
        <div className="tw-search" role="search">
            <Search size={17} />
            <input type="search" enterKeyHint="search" aria-label="搜索推文、账号或话题" placeholder="搜索推文、账号或 #话题" value={q} autoFocus={autoFocus}
                onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing && q.trim()) { e.currentTarget.blur(); onSearch(q.trim()); } }} />
            {q && <button type="button" aria-label="清空" onClick={() => setQ("")}><X size={16} /></button>}
        </div>
    );
}

export function ExplorePage() {
    const { world, viewer, push } = useTw();
    const { data, error, retry } = useLive(async () => {
        const [trends, people, hot] = await Promise.all([loadTrends(world.id, viewer.id), suggestAccounts(world.id, viewer.id), loadFeed(world, viewer.id, "foryou", 5)]);
        return { trends, people, hot: hot.items.filter(i => i.view.likes + i.view.replies + i.view.reposts + i.view.quotes > 0) };
    }, [world.id, viewer.id]);
    return (
        <>
            <header className="tw-header is-search"><SearchBar onSearch={q => push({ page: "search", q })} /></header>
            {error ? <LoadError retry={retry} /> : !data ? <Skeleton /> : (
                <>
                    <button type="button" className="tw-trend" onClick={() => push({ page: "community" })}><b>社区</b><small>发现、加入或创建</small></button>
                    <button type="button" className="tw-trend" onClick={() => push({ page: "events" })}><b>事件档案</b><small>正在发生和已经结束的事</small></button>
                    <TrendHistory />
                    <h2 className="tw-section">近 7 天的话题</h2>
                    {data.trends.length ? data.trends.map((t, i) => (
                        <button type="button" className="tw-trend" key={t.tag} onClick={() => push({ page: "search", q: `#${t.tag}` })}>
                            <i>{i + 1}</i><span><b>#{t.tag}</b><small>{t.people} 人参与，{t.posts} 条推文</small></span>
                        </button>
                    )) : <p className="tw-hint">还没有人带话题。在推文里写 #话题 就会出现在这里。</p>}
                    {data.people.length > 0 && <><h2 className="tw-section">还没关注的人</h2>{data.people.map(row => <PersonLine key={row.account.id} row={row} />)}</>}
                    <h2 className="tw-section">正在被讨论</h2>
                    {data.hot.length ? data.hot.map(item => <PostCard key={item.key} view={item.view} />) : <p className="tw-hint">有人点赞、回复或转发后，热门推文会排在这里。</p>}
                </>
            )}
        </>
    );
}

export function SearchPage({ q }: { q: string }) {
    const { world, viewer, back } = useTw();
    const [query, setQuery] = useState(q);
    const [limit, setLimit] = useState(30);
    const { data, error, retry } = useLive(() => searchWorld(world.id, viewer.id, query, limit), [world.id, viewer.id, query, limit]);
    return (
        <>
            <PageHeader title={<SearchBar key={query} initial={query} onSearch={next => { setLimit(30); setQuery(next); }} />} onBack={back} />
            {error ? <LoadError retry={retry} /> : !data ? <Skeleton /> : !data.people.length && !data.items.length
                ? <Empty title={`没有找到“${query}”`} text="换个说法试试，或者搜索 @用户名。" />
                : <>
                    {data.people.map(row => <PersonLine key={row.account.id} row={row} />)}
                    {data.items.map(item => <PostCard key={item.key} view={item.view} />)}
                    {data.more && <button type="button" className="tw-btn is-ghost tw-load" onClick={() => setLimit(n => n + 30)}>显示更多</button>}
                </>}
        </>
    );
}

// ── 推文详情 ──

export function ThreadPage({ id }: { id: string }) {
    const { world, accounts, viewer, back, compose, toast } = useTw();
    const [buzzing, setBuzzing] = useState(false);
    const buzz = async () => { setBuzzing(true); await runBuzz(world, id, toast); setBuzzing(false); };
    const { data, error, retry } = useLive(() => loadThread(id, viewer.id), [id, viewer.id]);
    return (
        <>
            <PageHeader title="推文" onBack={back} />
            {error ? <LoadError retry={retry} /> : data === undefined ? <Skeleton rows={3} /> : data === null ? <GonePost /> : (
                <>
                    {data.missingParent && <p className="tw-gone-row">上一条推文已不可见</p>}
                    {data.ancestors.map((v, i) => <PostCard key={v.post.id} view={v} connect hideReplyTo={i > 0} />)}
                    <PostCard view={data.focus} focus hideReplyTo={data.ancestors.length > 0} onDeleted={back} />
                    {(data.focus.post.authorId === accounts.user.id || data.focus.post.authorId === accounts.couple.id) &&
                        <button type="button" className="tw-btn is-ghost tw-load" disabled={buzzing} onClick={() => void buzz()}>{buzzing ? "大家正在赶来" : "来一波互动"}</button>}
                    <button type="button" className="tw-replybar" onClick={() => compose({ replyToId: id })}><Avatar account={viewer} size={32} /><span>写下你的回复</span></button>
                    {data.replies.map(v => <PostCard key={v.post.id} view={v} hideReplyTo />)}
                    {!data.replies.length && <p className="tw-end">还没有回复</p>}
                </>
            )}
        </>
    );
}

// ── 主页（User / Char / NPC / 情侣共用） ──

function Album({ accountId }: { accountId: string }) {
    const [limit, setLimit] = useState(30);
    const [open, setOpen] = useState<number | null>(null);
    const { data, error, retry } = useLive(() => loadAlbum(accountId, limit + 1), [accountId, limit]);
    if (error) return <LoadError retry={retry} />;
    if (!data) return <div className="tw-album" aria-busy="true">{Array.from({ length: 9 }, (_, i) => <span className="tw-media-wait" key={i} />)}</div>;
    if (!data.length) return <Empty title="相册是空的" text="情侣账号发布的图片和视频会自动收进这里。" />;
    const items: TwMedia[] = data.slice(0, limit);
    return (
        <>
            <div className="tw-album">{items.map((m, i) => <button type="button" key={m.id} aria-label={`查看第 ${i + 1} 项`} onClick={() => setOpen(i)}><MediaView media={m} /></button>)}</div>
            {data.length > limit && <button type="button" className="tw-btn is-ghost tw-load" onClick={() => setLimit(n => n + 30)}>显示更多</button>}
            {open !== null && <Lightbox items={items} index={open} onClose={() => setOpen(null)} />}
        </>
    );
}

function CoupleStrip({ data }: { data: { likesReceived: number; repostsReceived: number } }) {
    const { accounts, push } = useTw();
    const { data: signed } = useLive(async () => {
        const posts = await twitterDb.posts.where("[authorId+createdAt]").between([accounts.couple.id, 0], [accounts.couple.id, Infinity]).toArray();
        return { user: posts.filter(p => p.signedBy === accounts.user.id).length, char: posts.filter(p => p.signedBy === accounts.char.id).length };
    }, [accounts.couple.id]);
    const line = (a: TwAccount, n?: number) => (
        <button type="button" onClick={() => push({ page: "profile", id: a.id })}><Avatar account={a} size={36} /><span><b>{a.name}</b><small>执笔 {n ?? "…"} 条</small></span></button>
    );
    return (
        <div className="tw-couple">
            <div className="tw-couple-pair">{line(accounts.user, signed?.user)}<i />{line(accounts.char, signed?.char)}</div>
            <p>一起经营了 {Math.floor((Date.now() - accounts.couple.createdAt) / 86_400_000) + 1} 天，收到 {count(data.likesReceived)} 个赞、{count(data.repostsReceived)} 次转发</p>
        </div>
    );
}

export function ProfilePage({ id, root }: { id: string; root?: boolean }) {
    const { viewer, accounts, back, push, openSheet, closeSheet } = useTw();
    const [tab, setTab] = useState<ProfileTab>("posts");
    const { data, error, retry } = useLive(() => loadProfile(id, viewer.id), [id, viewer.id]);
    const onBack = root ? undefined : back;
    if (error) return <><PageHeader title="主页" onBack={onBack} /><LoadError retry={retry} /></>;
    if (data === undefined) return <><PageHeader title="主页" onBack={onBack} /><Skeleton /></>;
    if (data === null) return <><PageHeader title="主页" onBack={onBack} /><Empty title="账号不存在" /></>;
    const { account } = data;
    const mine = id === accounts.user.id || id === accounts.couple.id;
    const couple = account.kind === "couple";
    const tabs: [ProfileTab, string][] = [["posts", "推文"], ["replies", "回复"], ["media", couple ? "相册" : "媒体"], ["likes", "喜欢"]];
    const blank: Record<ProfileTab, [string, string]> = {
        posts: [mine ? "还没有推文" : `${account.name} 还没发过推文`, mine ? "点右下角的按钮写第一条。" : "发布后会显示在这里。"],
        replies: ["还没有回复", "参与过的讨论会显示在这里。"],
        media: ["还没有媒体", "发布的图片和视频会显示在这里。"],
        likes: ["还没有喜欢的推文", "点过赞的推文会显示在这里。"],
    };
    return (
        <>
            <PageHeader title={account.name} sub={`${count(data.postCount)} 条推文`} onBack={onBack}
                right={id !== viewer.id && !mine ? <button type="button" className="tw-icon-btn" aria-label="更多操作" onClick={() => openSheet(<><SheetItem icon={<IdCard size={20} />} onClick={() => { closeSheet(); push({ page: "agent", id }); }}>人物资料</SheetItem><RelationItems target={account} /></>)}><MoreHorizontal size={20} /></button> : undefined} />
            <div className="tw-banner">{account.bannerUrl && <img src={account.bannerUrl} alt="" />}</div>
            <section className="tw-profile">
                <div className="tw-profile-top">
                    <Avatar account={account} size={76} />
                    {mine && <button type="button" className="tw-btn is-ghost" onClick={() => push({ page: "edit", id })}>编辑资料</button>}
                    {id !== viewer.id && !data.blocking && !data.blockedBy && <FollowButton row={data} />}
                    {viewer.kind === "user" && id !== viewer.id && account.kind !== "couple" && !data.blocking && !data.blockedBy && <button type="button" className="tw-btn is-ghost" onClick={() => push({ page: "chat", id })}>私信</button>}
                </div>
                <h2>{account.name}</h2>
                <p className="tw-handle">@{account.handle}{data.followsViewer && id !== viewer.id ? <span>关注了你</span> : null}</p>
                {account.bio && <p className="tw-bio"><PostText text={account.bio} /></p>}
                <div className="tw-counts">
                    <button type="button" onClick={() => push({ page: "people", kind: "following", id })}><b>{count(data.following)}</b> 正在关注</button>
                    <button type="button" onClick={() => push({ page: "people", kind: "followers", id })}><b>{count(data.followers)}</b> 粉丝</button>
                    <button type="button" onClick={() => push({ page: "people", kind: "friends", id })}>好友</button>
                </div>
                {couple && <CoupleStrip data={data} />}
            </section>
            {data.blocking || data.blockedBy ? <Empty title={data.blocking ? `你已屏蔽 @${account.handle}` : `@${account.handle} 屏蔽了你`} text={data.blocking ? "可以在右上角菜单里取消屏蔽。" : "你看不到对方的推文。"} /> : (
                <>
                    <Tabs<ProfileTab> items={tabs} value={tab} onChange={setTab} />
                    {couple && tab === "media" ? <Album accountId={id} />
                        : <Feed key={`${id}:${tab}:${viewer.id}`} showPin={tab === "posts"} load={limit => loadProfileFeed(id, viewer.id, tab, limit)} deps={[id, viewer.id, tab]} empty={<Empty title={blank[tab][0]} text={blank[tab][1]} />} />}
                </>
            )}
        </>
    );
}

export function EditProfilePage({ id }: { id: string }) {
    const { accounts, run, back, toast } = useTw();
    const account = id === accounts.couple.id ? accounts.couple : accounts.user;
    const [form, setForm] = useState({ name: account.name, handle: account.handle, bio: account.bio, avatarUrl: account.avatarUrl ?? "", bannerUrl: account.bannerUrl ?? "" });
    const [busy, setBusy] = useState(false);
    const pick = async (key: "avatarUrl" | "bannerUrl", file?: File) => {
        if (!file) return;
        try { const url = await cropToDataUrl(file, key === "avatarUrl" ? 400 : 1200, 400); setForm(f => ({ ...f, [key]: url })); }
        catch { toast("无法读取这张图片"); }
    };
    const picker = (key: "avatarUrl" | "bannerUrl", label: string) => (
        <label className="tw-pick" aria-label={label}><Camera size={19} /><input type="file" accept="image/*" hidden onChange={e => { void pick(key, e.target.files?.[0]); e.target.value = ""; }} /></label>
    );
    const save = async () => {
        setBusy(true);
        const ok = await run(() => updateProfile(AS_USER, account.id, form), "资料已保存");
        setBusy(false);
        if (ok) back();
    };
    return (
        <>
            <PageHeader title={account.kind === "couple" ? "编辑情侣账号" : "编辑资料"} onBack={back} right={<button type="button" className="tw-btn" disabled={busy || !form.name.trim()} onClick={() => void save()}>保存</button>} />
            <div className="tw-banner">{form.bannerUrl && <img src={form.bannerUrl} alt="" />}{picker("bannerUrl", "更换主页背景")}</div>
            <div className="tw-form">
                <div className="tw-edit-avatar"><Avatar account={{ ...account, name: form.name || account.name, avatarUrl: form.avatarUrl || undefined }} size={76} />{picker("avatarUrl", "更换头像")}</div>
                {(form.avatarUrl || form.bannerUrl) && <div className="tw-inline">
                    {form.avatarUrl && <button type="button" className="tw-btn is-ghost is-small" onClick={() => setForm({ ...form, avatarUrl: "" })}>移除头像</button>}
                    {form.bannerUrl && <button type="button" className="tw-btn is-ghost is-small" onClick={() => setForm({ ...form, bannerUrl: "" })}>移除背景</button>}
                </div>}
                <label>昵称<input value={form.name} maxLength={50} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
                <label>用户名<input value={form.handle} maxLength={20} autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={e => setForm({ ...form, handle: e.target.value })} /><small>3–20 位字母、数字或下划线，在这个世界里不能重复</small></label>
                <label>简介<textarea value={form.bio} maxLength={300} rows={4} onChange={e => setForm({ ...form, bio: e.target.value })} /></label>
            </div>
        </>
    );
}

// ── 列表页 ──

const PEOPLE: Record<PeopleKind, [string, string]> = {
    followers: ["粉丝", "还没有粉丝"], following: ["正在关注", "还没有关注任何人"], friends: ["好友", "还没有互相关注的好友"], likes: ["点赞的人", "还没有人点赞"],
    reposts: ["转发的人", "还没有人转发"], blocks: ["已屏蔽", "没有屏蔽任何人"], mutes: ["已静音", "没有静音任何人"],
};
export function PeoplePage({ kind, id }: { kind: PeopleKind; id: string }) {
    const { viewer, back, openSheet } = useTw();
    const { data, error, retry } = useLive(() => loadPeople(kind, id, viewer.id), [kind, id, viewer.id]);
    const manage = kind === "blocks" || kind === "mutes";
    return (
        <>
            <PageHeader title={PEOPLE[kind][0]} onBack={back} />
            {error ? <LoadError retry={retry} /> : !data ? <Skeleton /> : !data.length ? <Empty title={PEOPLE[kind][1]} /> : data.map(row => (
                <div key={row.account.id} className={manage ? "tw-manage-row" : undefined}>
                    <PersonLine row={row} action={!manage} />
                    {manage && <button type="button" className="tw-btn is-ghost is-small" onClick={() => openSheet(<RelationItems target={row.account} />)}>管理</button>}
                </div>
            ))}
        </>
    );
}

export function BookmarksPage() {
    const { viewer, back } = useTw();
    return (
        <>
            <PageHeader title="收藏" sub={`@${viewer.handle}，只有你能看到`} onBack={back} />
            <Feed load={limit => loadBookmarks(viewer.id, limit)} deps={[viewer.id]} empty={<Empty title="还没有收藏" text="点推文下方的书签图标，就能存到这里。" />} />
        </>
    );
}

export function DraftsPage() {
    const { accounts, back, compose, run } = useTw();
    const { data, error, retry } = useLive(async () => (await Promise.all([loadDrafts(accounts.user.id), loadDrafts(accounts.couple.id)])).flat().sort((a, b) => b.updatedAt - a.updatedAt), [accounts.user.id, accounts.couple.id]);
    return (
        <>
            <PageHeader title="草稿" onBack={back} />
            {error ? <LoadError retry={retry} /> : !data ? <Skeleton /> : !data.length ? <Empty title="没有草稿" text="写到一半关闭时，可以选择保存到这里。" /> : data.map(d => (
                <div className="tw-person" key={d.id}>
                    <button type="button" onClick={() => compose({ draftId: d.id })}>
                        <Avatar account={d.accountId === accounts.couple.id ? accounts.couple : accounts.user} />
                        <span><b className="tw-draft-text">{d.text.trim() || (d.media.length ? `${d.media.length} 个媒体` : "未填写正文")}</b><small>{d.replyToId ? "回复，" : d.quoteOfId ? "引用，" : ""}{shortTime(d.updatedAt)}{d.media.length && d.text.trim() ? `，${d.media.length} 个媒体` : ""}{d.pollOptions ? "，投票" : ""}</small></span>
                    </button>
                    <button type="button" className="tw-icon-btn" aria-label="删除草稿" onClick={() => void run(() => deleteDraft(AS_USER, d.id), "草稿已删除")}><Trash2 size={18} /></button>
                </div>
            ))}
        </>
    );
}

function TrendHistory() {
    const { world, push } = useTw();
    const { data } = useLive(async () => trendHistory(await twitterDb.posts.where("[worldId+createdAt]").between([world.id, Date.now() - 15 * 86_400_000], [world.id, Infinity]).toArray(), Date.now()), [world.id]);
    if (!data?.length) return null;
    return (
        <details className="tw-section">
            <summary>历史热搜</summary>
            {data.map(d => (
                <div key={d.day}>
                    <small>{new Date(d.day).toLocaleDateString("zh-CN")}</small>
                    {d.tags.map(t => <button type="button" className="tw-trend" key={t.tag} onClick={() => push({ page: "search", q: `#${t.tag}` })}><b>#{t.tag}</b><small>{t.people} 人参与</small></button>)}
                </div>
            ))}
        </details>
    );
}
