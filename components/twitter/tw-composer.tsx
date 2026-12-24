"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, FileText, Hash, ImagePlus, Plus, Trash2, Video, X } from "lucide-react";
import { AS_USER, createPost, newTwitterId, saveDraft } from "@/lib/twitter-service";
import { loadThread } from "@/lib/twitter-queries";
import { twitterDb } from "@/lib/twitter-db";
import { TW_MAX_IMAGES, TW_MAX_VIDEO_BYTES, TW_SHORT_LIMIT, TW_TEXT_LIMIT, type TwMediaInput } from "@/lib/twitter-types";
import { Avatar, compressImage, MediaView, SheetItem, shortTime, useLive, useTw, type ComposeOptions } from "./tw-ui";
import { runBuzz } from "./tw-buzz";

const HOURS: [number, string][] = [[1, "1 小时"], [24, "1 天"], [72, "3 天"], [168, "7 天"]];

export function Composer({ options, onClose }: { options: ComposeOptions; onClose: () => void }) {
    const { world, accounts, viewer, run, toast, openSheet, closeSheet, push } = useTw();
    const [accountId, setAccountId] = useState(viewer.id);
    const [text, setText] = useState(options.text ?? "");
    const [media, setMedia] = useState<TwMediaInput[]>([]);
    const [poll, setPoll] = useState<{ options: string[]; hours: number } | null>(null);
    const [links, setLinks] = useState({ replyToId: options.replyToId, quoteOfId: options.quoteOfId });
    const [busy, setBusy] = useState(false);
    const [ready, setReady] = useState(!options.draftId);
    const postId = useMemo(() => newTwitterId("p"), []);
    const area = useRef<HTMLTextAreaElement>(null);
    const account = accountId === accounts.couple.id ? accounts.couple : accounts.user;
    const contextId = links.replyToId ?? links.quoteOfId;
    const { data: context } = useLive(async () => contextId ? await loadThread(contextId, accountId) : undefined, [contextId, accountId]);

    useEffect(() => {
        if (!options.draftId) return;
        let gone = false;
        void twitterDb.drafts.get(options.draftId).then(draft => {
            if (gone) return;
            if (draft) {
                setAccountId(draft.accountId); setText(draft.text); setMedia(draft.media);
                setPoll(draft.pollOptions ? { options: draft.pollOptions, hours: draft.pollHours ?? 24 } : null);
                setLinks({ replyToId: draft.replyToId, quoteOfId: draft.quoteOfId });
            }
            setReady(true);
        });
        return () => { gone = true; };
    }, [options.draftId]);

    useEffect(() => { if (ready) area.current?.focus(); }, [ready]);
    useEffect(() => {
        const el = area.current;
        if (el) { el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; }
    }, [text, ready]);

    const hasVideo = media.some(m => m.kind === "video");
    const dirty = Boolean(text.trim() || media.length || poll?.options.some(o => o.trim()));
    const pollOk = !poll || (text.trim() && poll.options.filter(o => o.trim()).length >= 2);
    const canPost = !busy && ready && Boolean(pollOk) && text.trim().length <= TW_TEXT_LIMIT && Boolean(text.trim() || media.length || links.quoteOfId);

    async function addImages(files: FileList | null) {
        const picked = Array.from(files ?? []);
        const room = TW_MAX_IMAGES - media.length;
        if (picked.length > room) toast(`最多 ${TW_MAX_IMAGES} 张图片`);
        for (const file of picked.slice(0, room)) {
            try { const image = await compressImage(file); setMedia(list => [...list, { kind: "image", ...image }]); }
            catch { toast(`无法读取 ${file.name}`); }
        }
    }
    function addVideo(file?: File) {
        if (!file) return;
        if (file.size > TW_MAX_VIDEO_BYTES) { toast("视频不能超过 50 MB"); return; }
        const url = URL.createObjectURL(file);
        const probe = document.createElement("video");
        probe.preload = "metadata";
        probe.onloadedmetadata = () => { setMedia([{ kind: "video", blob: file, width: probe.videoWidth, height: probe.videoHeight }]); URL.revokeObjectURL(url); };
        probe.onerror = () => { toast("这个视频格式无法播放"); URL.revokeObjectURL(url); };
        probe.src = url;
    }

    async function publish() {
        if (!canPost) return;
        setBusy(true);
        const ok = await run(() => createPost(AS_USER, { id: postId, accountId, text, media, poll: poll ?? undefined, ...links, draftId: options.draftId }), links.replyToId ? "回复已发布" : "推文已发布");
        setBusy(false);
        if (ok) {
            onClose();
            if (!links.replyToId) void runBuzz(world, postId, toast);
        }
    }
    async function keepDraft() {
        closeSheet();
        if (await run(() => saveDraft(AS_USER, { id: options.draftId, accountId, text, media, pollOptions: poll?.options, pollHours: poll?.hours, ...links }), "已存入草稿")) onClose();
    }
    function close() {
        if (busy) return;
        if (!dirty) { onClose(); return; }
        openSheet(
            <>
                <SheetItem icon={<FileText size={20} />} onClick={() => void keepDraft()}>保存草稿</SheetItem>
                <SheetItem danger icon={<Trash2 size={20} />} onClick={() => { closeSheet(); onClose(); }}>{options.draftId ? "放弃本次修改" : "不保存"}</SheetItem>
            </>);
    }

    const left = TW_TEXT_LIMIT - text.trim().length;
    return (
        <section className="tw-composer" role="dialog" aria-modal="true" aria-label="发推">
            <header className="tw-header">
                <button type="button" className="tw-icon-btn" aria-label="关闭" onClick={close}><X size={22} /></button>
                <div className="tw-header-title" />
                {!dirty && !contextId && <button type="button" className="tw-btn is-text" onClick={() => { onClose(); push({ page: "drafts" }); }}>草稿</button>}
                <button type="button" className="tw-btn" disabled={!canPost} onClick={() => void publish()}>{busy ? "发布中" : links.replyToId ? "回复" : "发布"}</button>
            </header>
            <div className="tw-composer-body">
                <div className="tw-identity" role="radiogroup" aria-label="用哪个账号发布">
                    {[accounts.user, accounts.couple].map(a => (
                        <button type="button" key={a.id} role="radio" aria-checked={a.id === accountId} onClick={() => setAccountId(a.id)}><Avatar account={a} size={24} />{a.name}</button>
                    ))}
                </div>
                {links.replyToId && <p className="tw-context">{context === undefined ? "正在读取原推" : context ? `回复 @${context.focus.author.handle}：${context.focus.post.text.slice(0, 60) || "[媒体]"}` : "原推已不可见，无法回复"}</p>}
                <div className="tw-composer-row">
                    <Avatar account={account} />
                    <textarea ref={area} value={text} maxLength={TW_TEXT_LIMIT} rows={3} onChange={e => setText(e.target.value)}
                        placeholder={links.replyToId ? "写下你的回复" : links.quoteOfId ? "说说你的看法" : poll ? "想问大家什么？" : account.kind === "couple" ? "记录你们的事" : "有什么新鲜事？"} />
                </div>
                {media.length > 0 && <div className="tw-compose-media">{media.map((m, i) => (
                    <figure key={i}><MediaView media={m} controls /><button type="button" aria-label="移除" onClick={() => setMedia(list => list.filter((_, n) => n !== i))}><X size={16} /></button></figure>
                ))}</div>}
                {poll && <fieldset className="tw-compose-poll">
                    {poll.options.map((o, i) => (
                        <label key={i}><input value={o} maxLength={25} placeholder={`选项 ${i + 1}`} onChange={e => setPoll({ ...poll, options: poll.options.map((x, n) => n === i ? e.target.value : x) })} />
                            {poll.options.length > 2 && <button type="button" className="tw-icon-btn" aria-label={`删除选项 ${i + 1}`} onClick={() => setPoll({ ...poll, options: poll.options.filter((_, n) => n !== i) })}><X size={16} /></button>}</label>
                    ))}
                    <div>
                        {poll.options.length < 4 && <button type="button" className="tw-btn is-text" onClick={() => setPoll({ ...poll, options: [...poll.options, ""] })}><Plus size={16} />加选项</button>}
                        <select aria-label="投票时长" value={poll.hours} onChange={e => setPoll({ ...poll, hours: Number(e.target.value) })}>{HOURS.map(([h, label]) => <option key={h} value={h}>{label}</option>)}</select>
                        <button type="button" className="tw-btn is-text" onClick={() => setPoll(null)}>移除投票</button>
                    </div>
                </fieldset>}
                {links.quoteOfId && context !== undefined && <div className={`tw-quote${context ? "" : " is-gone"}`}>{context ? <>
                    <div className="tw-byline"><Avatar account={context.focus.author} size={20} /><b>{context.focus.author.name}</b><span>@{context.focus.author.handle}</span><span>{shortTime(context.focus.post.createdAt)}</span></div>
                    <p>{context.focus.post.text.slice(0, 140) || "[媒体]"}</p></> : "原推已不可见，无法引用"}</div>}
            </div>
            <footer className="tw-composer-tools">
                <label className="tw-icon-btn" aria-label="添加图片" data-off={Boolean(poll) || hasVideo || media.length >= TW_MAX_IMAGES || undefined}><ImagePlus size={21} /><input type="file" accept="image/*" multiple hidden disabled={Boolean(poll) || hasVideo || media.length >= TW_MAX_IMAGES} onChange={e => { void addImages(e.target.files); e.target.value = ""; }} /></label>
                <label className="tw-icon-btn" aria-label="添加视频" data-off={Boolean(poll) || media.length > 0 || undefined}><Video size={21} /><input type="file" accept="video/*" hidden disabled={Boolean(poll) || media.length > 0} onChange={e => { addVideo(e.target.files?.[0]); e.target.value = ""; }} /></label>
                <button type="button" className="tw-icon-btn" aria-label="添加投票" disabled={Boolean(poll) || media.length > 0 || Boolean(links.replyToId)} onClick={() => setPoll({ options: ["", ""], hours: 24 })}><BarChart3 size={21} /></button>
                <button type="button" className="tw-icon-btn" aria-label="添加话题" onClick={() => { setText(t => `${t}${t && !/\s$/.test(t) ? " " : ""}#`); area.current?.focus(); }}><Hash size={20} /></button>
                <span>{text.trim().length > TW_SHORT_LIMIT ? `长文，还可写 ${left} 字` : text.trim().length || ""}</span>
            </footer>
        </section>
    );
}
