"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Bookmark, Copy, Heart, MessageCircle, MoreHorizontal, PenLine, Pin, Play, Quote, Repeat2, Trash2, UserMinus, UserPlus, VolumeX, Volume2, Ban } from "lucide-react";
import { AS_USER, deletePost, setBlock, setBookmark, setFollow, setLike, setMute, setPinned, setRepost, votePoll } from "@/lib/twitter-service";
import { accountByHandle, loadProfile } from "@/lib/twitter-queries";
import { TW_SHORT_LIMIT, type TwAccount, type TwFeedItem, type TwMedia, type TwPostView } from "@/lib/twitter-types";
import { Avatar, ConfirmSheet, count, Empty, fullTime, Lightbox, LoadError, MediaView, RichText, SheetItem, shortTime, Skeleton, useLive, useTw } from "./tw-ui";

const stop = (fn: () => void) => (e: MouseEvent) => { e.stopPropagation(); fn(); };

export function PostText({ text }: { text: string }) {
    const { world, push, toast } = useTw();
    return (
        <RichText
            text={text}
            onTag={tag => push({ page: "search", q: `#${tag}` })}
            onMention={async handle => {
                const account = await accountByHandle(world.id, handle);
                if (account) push({ page: "profile", id: account.id }); else toast(`这个世界里没有 @${handle}`);
            }}
        />
    );
}

function MediaGrid({ media }: { media: TwMedia[] }) {
    const [open, setOpen] = useState<number | null>(null);
    if (!media.length) return null;
    const single = media.length === 1 ? media[0] : null;
    const ratio = single?.width && single.height ? Math.min(1.91, Math.max(0.8, single.width / single.height)) : 1.6;
    return (
        <>
            <div className="tw-media" data-count={media.length} style={{ aspectRatio: ratio }}>
                {media.map((m, i) => (
                    <button type="button" key={m.id} aria-label={m.kind === "video" ? "播放视频" : `查看第 ${i + 1} 张图片`} onClick={stop(() => setOpen(i))}>
                        <MediaView media={m} />{m.kind === "video" && <span className="tw-play"><Play size={24} fill="currentColor" /></span>}
                    </button>
                ))}
            </div>
            {open !== null && <div onClick={e => e.stopPropagation()}><Lightbox items={media} index={open} onClose={() => setOpen(null)} /></div>}
        </>
    );
}

function PollView({ view }: { view: TwPostView }) {
    const { viewer, run } = useTw();
    const { poll } = view.post;
    if (!poll || !view.votes) return null;
    const total = view.votes.reduce((a, b) => a + b, 0);
    const ended = Date.now() >= poll.endsAt;
    const reveal = ended || view.myVote !== undefined || view.post.authorId === viewer.id;
    const canVote = !ended && view.myVote === undefined;
    const left = poll.endsAt - Date.now();
    return (
        <div className="tw-poll">
            {poll.options.map((option, i) => {
                const share = total ? Math.round(view.votes![i] / total * 100) : 0;
                return (
                    <button type="button" key={option} disabled={!canVote} data-mine={view.myVote === i || undefined} onClick={stop(() => run(() => votePoll(AS_USER, viewer.id, view.post.id, i)))}>
                        {reveal && <i style={{ width: `${share}%` }} />}
                        <span>{option}{view.myVote === i ? "（已投）" : ""}</span>{reveal && <b>{share}%</b>}
                    </button>
                );
            })}
            <small>{total} 票，{ended ? "已结束" : left > 86_400_000 ? `还剩 ${Math.ceil(left / 86_400_000)} 天` : left > 3_600_000 ? `还剩 ${Math.ceil(left / 3_600_000)} 小时` : `还剩 ${Math.max(1, Math.ceil(left / 60_000))} 分钟`}</small>
        </div>
    );
}

function QuoteCard({ view }: { view: TwPostView | null }) {
    const { push } = useTw();
    if (!view) return <div className="tw-quote is-gone">这条推文已不可见</div>;
    return (
        <div className="tw-quote" role="link" tabIndex={0} onClick={stop(() => push({ page: "thread", id: view.post.id }))} onKeyDown={e => { if (e.key === "Enter") { e.stopPropagation(); push({ page: "thread", id: view.post.id }); } }}>
            <div className="tw-byline"><Avatar account={view.author} size={20} /><b>{view.author.name}</b><span>@{view.author.handle}</span><span>{shortTime(view.post.createdAt)}</span></div>
            {view.post.text && <p>{view.post.text.length > 140 ? `${view.post.text.slice(0, 140)}…` : view.post.text}</p>}
            {view.media.length > 0 && <small>{view.media[0].kind === "video" ? "含视频" : `含 ${view.media.length} 张图片`}</small>}
        </div>
    );
}

/** 对某个账号的关系操作，推文菜单和主页菜单共用 */
export function RelationItems({ target }: { target: TwAccount }) {
    const { viewer, run, closeSheet, openSheet } = useTw();
    const { data } = useLive(() => loadProfile(target.id, viewer.id), [target.id, viewer.id]);
    if (!data || target.id === viewer.id) return null;
    const go = (action: () => Promise<unknown>, done: string) => { closeSheet(); void run(action, done); };
    return (
        <>
            {!data.blocking && !data.blockedBy && <SheetItem icon={data.isFollowing ? <UserMinus size={20} /> : <UserPlus size={20} />}
                onClick={() => go(() => setFollow(AS_USER, viewer.id, target.id, !data.isFollowing), data.isFollowing ? "已取消关注" : "已关注")}>{data.isFollowing ? "取消关注" : "关注"} @{target.handle}</SheetItem>}
            <SheetItem icon={data.muted ? <Volume2 size={20} /> : <VolumeX size={20} />} hint={data.muted ? undefined : "不再出现在时间线，对方不会知道"}
                onClick={() => go(() => setMute(AS_USER, viewer.id, target.id, !data.muted), data.muted ? "已取消静音" : "已静音")}>{data.muted ? "取消静音" : "静音"} @{target.handle}</SheetItem>
            {viewer.kind !== "couple" && target.kind !== "couple" && (data.blocking
                ? <SheetItem icon={<Ban size={20} />} onClick={() => go(() => setBlock(AS_USER, viewer.id, target.id, false), "已取消屏蔽")}>取消屏蔽 @{target.handle}</SheetItem>
                : <SheetItem danger icon={<Ban size={20} />} onClick={() => openSheet(<ConfirmSheet title={`屏蔽 @${target.handle}？`} text="双方会互相取消关注，看不到彼此的推文，也无法互动。" action="屏蔽" onConfirm={() => void run(() => setBlock(AS_USER, viewer.id, target.id, true), "已屏蔽")} />)}>屏蔽 @{target.handle}</SheetItem>)}
        </>
    );
}

function PostMenu({ view, onDeleted }: { view: TwPostView; onDeleted?: () => void }) {
    const { accounts, run, closeSheet, openSheet, toast } = useTw();
    const mine = view.author.id === accounts.user.id || view.author.id === accounts.couple.id;
    return (
        <>
            {mine && !view.post.replyToId && <SheetItem icon={<Pin size={20} />} onClick={() => { closeSheet(); void run(() => setPinned(AS_USER, view.post.id, !view.pinned), view.pinned ? "已取消置顶" : "已置顶到主页"); }}>{view.pinned ? "取消置顶" : "置顶到主页"}</SheetItem>}
            {view.post.text && <SheetItem icon={<Copy size={20} />} onClick={async () => {
                closeSheet();
                try { await navigator.clipboard.writeText(view.post.text); toast("已复制"); } catch { toast("系统不允许复制，请长按选取文字"); }
            }}>复制正文</SheetItem>}
            {!mine && <RelationItems target={view.author} />}
            {mine && <SheetItem danger icon={<Trash2 size={20} />} onClick={() => openSheet(
                <ConfirmSheet title="删除这条推文？" text="点赞、转发和收藏会一起消失，别人的回复会保留。删除后无法恢复。" action="删除"
                    onConfirm={() => void run(() => deletePost(AS_USER, view.post.id), "已删除").then(ok => { if (ok) onDeleted?.(); })} />)}>删除</SheetItem>}
        </>
    );
}

export function PostActions({ view }: { view: TwPostView }) {
    const { viewer, run, compose, openSheet, closeSheet } = useTw();
    const id = view.post.id;
    return (
        <div className="tw-actions">
            <button type="button" aria-label={`回复，${view.replies} 条`} onClick={stop(() => compose({ replyToId: id }))}><MessageCircle size={18} />{view.replies > 0 && <span>{count(view.replies)}</span>}</button>
            <button type="button" aria-label={`转发，${view.reposts + view.quotes} 次`} aria-pressed={view.reposted} data-kind="repost" onClick={stop(() => openSheet(
                <>
                    <SheetItem icon={<Repeat2 size={20} />} onClick={() => { closeSheet(); void run(() => setRepost(AS_USER, viewer.id, id, !view.reposted), view.reposted ? "已取消转发" : "已转发"); }}>{view.reposted ? "取消转发" : "转发"}</SheetItem>
                    <SheetItem icon={<Quote size={20} />} onClick={() => { closeSheet(); compose({ quoteOfId: id }); }}>引用</SheetItem>
                </>))}><Repeat2 size={19} />{view.reposts + view.quotes > 0 && <span>{count(view.reposts + view.quotes)}</span>}</button>
            <button type="button" aria-label={`点赞，${view.likes} 个`} aria-pressed={view.liked} data-kind="like" onClick={stop(() => run(() => setLike(AS_USER, viewer.id, id, !view.liked)))}><Heart size={18} fill={view.liked ? "currentColor" : "none"} />{view.likes > 0 && <span>{count(view.likes)}</span>}</button>
            <button type="button" aria-label="收藏" aria-pressed={view.bookmarked} onClick={stop(() => run(() => setBookmark(AS_USER, viewer.id, id, !view.bookmarked), view.bookmarked ? "已移出收藏" : "已收藏"))}><Bookmark size={18} fill={view.bookmarked ? "currentColor" : "none"} /></button>
        </div>
    );
}

type PostCardProps = { view: TwPostView; repostedBy?: TwAccount; focus?: boolean; connect?: boolean; showPin?: boolean; hideReplyTo?: boolean; onDeleted?: () => void };

export function PostCard({ view, repostedBy, focus, connect, showPin, hideReplyTo, onDeleted }: PostCardProps) {
    const { push, openSheet, viewer } = useTw();
    const { post, author, signer } = view;
    const openProfile = stop(() => push({ page: "profile", id: author.id }));
    const long = !focus && post.text.length > TW_SHORT_LIMIT;
    const menu = <button type="button" className="tw-icon-btn tw-more" aria-label="更多操作" onClick={stop(() => openSheet(<PostMenu view={view} onDeleted={onDeleted} />))}><MoreHorizontal size={18} /></button>;
    const body = (
        <>
            {view.replyTo && !hideReplyTo && <p className="tw-context">{view.replyTo.handle ? `回复 @${view.replyTo.handle}` : "回复一条已删除的推文"}</p>}
            {post.text && <div className={`tw-text${focus ? " is-focus" : ""}`}><PostText text={long ? `${post.text.slice(0, TW_SHORT_LIMIT)}…` : post.text} />{long && <button type="button" className="tw-link tw-unfold" onClick={stop(() => push({ page: "thread", id: post.id }))}>显示全文</button>}</div>}
            <MediaGrid media={view.media} />
            <PollView view={view} />
            {view.quote !== undefined && <QuoteCard view={view.quote} />}
            {signer && <p className="tw-sign"><PenLine size={12} />{signer.name} 执笔</p>}
        </>
    );
    if (focus) return (
        <article className="tw-post is-focus">
            <div className="tw-focus-head">
                <button type="button" aria-label={`${author.name} 的主页`} onClick={openProfile}><Avatar account={author} size={46} /></button>
                <button type="button" className="tw-focus-name" onClick={openProfile}><b>{author.name}</b><span>@{author.handle}</span></button>{menu}
            </div>
            {body}
            <p className="tw-fulltime">{fullTime(post.createdAt)}</p>
            {(view.likes > 0 || view.reposts > 0 || view.quotes > 0) && <div className="tw-counts">
                {view.reposts > 0 && <button type="button" onClick={() => push({ page: "people", kind: "reposts", id: post.id })}><b>{count(view.reposts)}</b> 转发</button>}
                {view.quotes > 0 && <span><b>{count(view.quotes)}</b> 引用</span>}
                {view.likes > 0 && <button type="button" onClick={() => push({ page: "people", kind: "likes", id: post.id })}><b>{count(view.likes)}</b> 点赞</button>}
            </div>}
            <PostActions view={view} />
        </article>
    );
    return (
        <article className={`tw-post${connect ? " is-connected" : ""}`} onClick={() => push({ page: "thread", id: post.id })}>
            {repostedBy && <p className="tw-context is-top"><Repeat2 size={14} />{repostedBy.id === viewer.id ? "你" : repostedBy.name} 转发了</p>}
            {showPin && view.pinned && <p className="tw-context is-top"><Pin size={13} />置顶</p>}
            <div className="tw-post-row">
                <button type="button" className="tw-post-face" aria-label={`${author.name} 的主页`} onClick={openProfile}><Avatar account={author} /></button>
                <div className="tw-post-main">
                    <div className="tw-byline"><button type="button" onClick={openProfile}><b>{author.name}</b></button><span>@{author.handle}</span><button type="button" className="tw-when" aria-label={`打开推文，${fullTime(post.createdAt)}`}>{shortTime(post.createdAt)}</button>{menu}</div>
                    {body}
                    <PostActions view={view} />
                </div>
            </div>
        </article>
    );
}

type FeedProps = { load: (limit: number) => Promise<{ items: TwFeedItem[]; more: boolean }>; deps: unknown[]; empty: React.ReactNode; showPin?: boolean };

export function Feed({ load, deps, empty, showPin }: FeedProps) {
    const [limit, setLimit] = useState(20);
    const { data, error, retry } = useLive(() => load(limit), [...deps, limit]);
    const tail = useRef<HTMLDivElement>(null);
    const size = data?.items.length ?? 0;
    const more = data?.more ?? false;
    useEffect(() => {
        if (!more || !tail.current) return;
        const io = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) setLimit(n => n + 20); }, { rootMargin: "400px" });
        io.observe(tail.current);
        return () => io.disconnect();
    }, [more, size]);
    if (error) return <LoadError retry={retry} />;
    if (!data) return <Skeleton />;
    if (!size) return <>{empty}</>;
    return (
        <>
            {data.items.map(item => <PostCard key={item.key} view={item.view} repostedBy={item.repostedBy} showPin={showPin} />)}
            {more ? <div ref={tail}><Skeleton rows={2} /></div> : <p className="tw-end">没有更多了</p>}
        </>
    );
}

export function GonePost() {
    return <Empty title="这条推文不见了" text="它可能已被删除，或因屏蔽关系不可见。" />;
}
