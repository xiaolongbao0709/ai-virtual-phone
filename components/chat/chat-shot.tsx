"use client";
// 聊天记录截图：整页复制当前聊天室（顶栏 / 底栏 / 壁纸 / 自定义 CSS 原样），只换内容
import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import { loadCharacters } from "@/lib/character-storage";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { loadChatMessages, loadChatSessions, type ChatMessage, type ChatSession } from "@/lib/chat-storage";
import { formatChatUiTime } from "@/lib/chat-time";
import { domToPng } from "@/lib/dom-to-png";
import { downloadFile } from "@/lib/download-utils";
import { buildShotDoc, type ShotHead } from "@/lib/chat-shot-doc";
import { parseAIResponse } from "@/lib/rich-message-parser";
import { ChatFallbackAvatar } from "./chat-fallback-avatar";
import "./chat-shot.css";

type Row = { msg: ChatMessage; me: boolean; name: string; avatar?: string | null; characterId?: string; circle?: boolean; viewer?: string };
type Shot = { title: string; group: boolean; rows: Row[]; avatars: ShotHead["avatars"] };
type Props = {
    message: ChatMessage;
    userName?: string;
    renderMessage: (msg: ChatMessage, characterId?: string, viewer?: string) => ReactNode;
};

/** 按指令从真实记录里取一段；角色只能截自己参与的私聊和群聊 */
function realShot(message: ChatMessage, userName: string): Shot {
    const chars = loadCharacters();
    const sessions = loadChatSessions();
    const current = sessions.find(s => s.id === message.sessionId);
    const selfId = message.senderCharacterId || current?.contactId || "";
    const mine = sessions.filter(s => s.isGroup ? s.participantIds?.includes(selfId) : s.contactId === selfId);
    const query = message.mediaData?.shotQuery;
    const want = query?.session || "当前";
    // 按会话名查找：群用群名，私聊用对方（用户）的名字
    const nameOf = (s: ChatSession) => s.isGroup ? s.groupName || "群聊" : userName;
    const target = want === "当前" ? current
        : want === "私聊" ? mine.find(s => !s.isGroup)
            : mine.find(s => nameOf(s) === want);
    if (!target) return { title: want, group: false, rows: [], avatars: [null] };

    // 角色手机的视角：TA 的消息在右边，用户和其他人在左边；私聊顶栏是用户
    const userAvatar = (target.isGroup
        ? resolveUserIdentity(undefined, "group_chat")
        : resolveUserIdentity(target.contactId, "chat"))?.avatarUrl;
    const title = target.isGroup
        ? `${target.groupName || "群聊"}(${(target.participantIds?.length || 0) + (target.isSpectator ? 0 : 1)})`
        : userName;
    const avatars = target.isGroup
        ? (target.participantIds || []).map(id => chars.find(c => c.id === id)?.avatar)
        : [userAvatar];
    const shot = { title, group: !!target.isGroup, avatars };

    // 只取发截图那一刻之前的内容，之后的新消息不会混进旧截图
    const history = loadChatMessages(target.id).filter(m =>
        (m.role === "user" || m.role === "assistant")
        && !m.isRetracted
        && m.id !== message.id
        && m.mediaType !== "tool_call" && m.mediaType !== "tool_result"
        && (m.content.trim() || m.mediaType)
        && m.createdAt <= message.createdAt
        && !(message.responseBatchId && m.responseBatchId === message.responseBatchId));
    const count = query?.count || 8;
    const keyword = query?.keyword;
    let start = -1;
    if (keyword) {
        for (let i = history.length - 1; i >= 0 && start < 0; i -= 1) {
            if (`${history[i].content}${history[i].mediaData?.label || ""}`.includes(keyword)) start = i;
        }
        if (start < 0) return { ...shot, rows: [] };
    }
    const picked = start >= 0 ? history.slice(start, start + count) : history.slice(-count);

    const rows = picked.map((m): Row => {
        if (m.role === "user") return { msg: { ...m, role: "assistant" }, me: false, name: userName, avatar: userAvatar };
        const id = m.senderCharacterId || target.contactId;
        const c = chars.find(x => x.id === id);
        const me = id === selfId;
        return { msg: { ...m, role: me ? "user" : "assistant" }, me, name: m.senderName || c?.name || "对方", avatar: c?.avatar, characterId: id };
    });
    // 红包显示角色自己领到的金额
    const selfName = chars.find(c => c.id === selfId)?.name;
    rows.forEach(row => {
        const d = row.msg.mediaData;
        if (row.msg.mediaType !== "red_packet" || !selfName) return;
        row.viewer = selfName;
        // 私聊里对方发给 TA 的红包没有领取明细，领了就是整个金额
        if (!target.isGroup && !row.me && d?.status === "opened" && d.amount != null) {
            row.msg = { ...row.msg, mediaData: { ...d, claimedAmounts: { [selfName]: d.amount, ...d.claimedAmounts } } };
        }
    });
    // 角色发图前做的圈画和涂抹
    const mask = (text: string) => (query?.mask || []).reduce((t, w) => t.split(w).join("▇▇"), text);
    const marked = rows.map((row): Row => {
        const { msg } = row;
        const circle = (query?.circle || []).some(w => msg.content.includes(w) || msg.mediaData?.label?.includes(w));
        const d = msg.mediaData;
        return { ...row, circle, name: mask(row.name), msg: { ...msg, content: mask(msg.content), mediaData: d && {
            ...d, label: d.label && mask(d.label), quotePreview: d.quotePreview && mask(d.quotePreview) } } };
    });
    return { ...shot, title: mask(shot.title), rows: marked };
}

/** 角色自己编写内容的截图（和别人的聊天等） */
function writtenShot(message: ChatMessage): Shot {
    const chars = loadCharacters();
    const selfId = message.senderCharacterId || loadChatSessions().find(s => s.id === message.sessionId)?.contactId;
    const self = chars.find(c => c.id === selfId);
    const items = message.mediaData?.shotItems || [];
    const others = [...new Set(items.map(i => i.name).filter(n => n !== "我" && n !== self?.name))];
    const rows = items.flatMap((item, i): Row[] => {
        const me = item.name === "我" || item.name === self?.name;
        const who = me ? self : chars.find(c => c.name === item.name);
        return parseAIResponse(item.text, []).parts.map((part, j) => ({
            me,
            name: item.name,
            avatar: who?.avatar,
            characterId: who?.id,
            msg: {
                ...part,
                id: `${message.id}-shot-${i}-${j}`,
                sessionId: message.sessionId,
                role: me ? "user" : "assistant",
                status: "sent",
                createdAt: message.createdAt,
            } as ChatMessage,
        }));
    });
    return {
        title: message.mediaData?.shotTitle || others[0] || "聊天记录",
        group: others.length > 1,
        rows,
        avatars: others.length ? others.map(n => chars.find(c => c.name === n)?.avatar) : [null],
    };
}

/** 和聊天室同样的消息结构，这样气泡类样式全部命中 */
function ShotRows({ shot, createdAt, renderMessage }: { shot: Shot; createdAt: string; renderMessage: Props["renderMessage"] }) {
    const { rows, group } = shot;
    const same = (a?: Row, b?: Row) => !!a && !!b && a.me === b.me && a.name === b.name;
    return (<>
        {rows.map((row, i) => {
            const role = row.me ? "user" : "assistant";
            const type = row.msg.mediaType;
            const media = !!type && !["quote", "audio", "video", "chat_record"].includes(type);
            return (
                <div key={row.msg.id} className="flex flex-col gap-4">
                    {i === 0 && (
                        <div className="flex justify-center w-full">
                            <span className="chat-sys-msg chat-time-label py-[2px] px-2 rounded select-none">
                                {formatChatUiTime(rows[0].msg.createdAt || createdAt)}
                            </span>
                        </div>
                    )}
                    <div
                        className="chat-msg-wrapper"
                        data-role={role}
                        {...(same(rows[i - 1], row) ? { "data-consecutive": "" } : {})}
                        {...(!same(row, rows[i + 1]) ? { "data-tail": "" } : {})}
                    >
                        {!row.me && (
                            <div className="chat-msg-avatar flex flex-col items-center gap-1 shrink-0">
                                <div className="w-[40px] h-[40px] rounded-[20px] bg-[var(--c-input)] overflow-hidden">
                                    {row.avatar ? <img src={row.avatar} className="w-full h-full object-cover" alt="" /> : <ChatFallbackAvatar />}
                                </div>
                            </div>
                        )}
                        <div className="chat-msg-content-wrap flex flex-col min-w-0 max-w-[70%]">
                            {group && !row.me && <span className="chat-group-sender-name">{row.name}</span>}
                            {type === "quote" && row.msg.mediaData?.quotePreview && (
                                <div className="chat-classic-reply"><span>{row.msg.mediaData.quotePreview}</span></div>
                            )}
                            <div
                                className={`chat-bubble-role-${role} ${media ? "chat-bubble-media" : ""} ${type === "gift" || type === "image" ? "rounded-none" : "rounded-md"} break-words relative`}
                                data-ui={row.me ? "bubble-user" : "bubble-bot"}
                                data-msg-id={`shot-${row.msg.id}`}
                                style={row.circle ? { outline: "2px solid #e5383b", outlineOffset: 3 } : undefined}
                            >
                                {row.msg.subtext && <strong className="chat-classic-subtext">{row.msg.subtext}</strong>}
                                {/* 不嵌套渲染截图；其余类型复用聊天室自己的气泡 */}
                                {type === "chat_screenshot" ? "[聊天记录截图]" : renderMessage(row.msg, row.characterId, row.viewer)}
                            </div>
                        </div>
                    </div>
                </div>
            );
        })}
    </>);
}

/** 按手机实际尺寸排版，再整体缩放；记录太长时拉成长截图 */
function Screen({ html, width, height, maxWidth, maxHeight, onReady }: {
    html: string; width: number; height: number; maxWidth: number; maxHeight?: number;
    onReady?: (page: HTMLElement | null) => void;
}) {
    const ref = useRef<HTMLIFrameElement>(null);
    const [full, setFull] = useState(height);
    const scale = Math.min(maxWidth / width, maxHeight ? maxHeight / full : 1, 1);
    const loaded = () => {
        const page = ref.current?.contentDocument?.querySelector<HTMLElement>(".chat-room-wrapper");
        const body = page?.querySelector<HTMLElement>(":scope > .page-body");
        if (!page || !body) return;
        const next = height + Math.max(0, body.scrollHeight - body.clientHeight);
        setFull(next);
        // 等 iframe 按新高度排版后再交出去
        window.setTimeout(() => onReady?.(page), 100);
    };
    return (
        <div className="cs-screen" style={{ width: width * scale, height: full * scale }}>
            <iframe
                ref={ref}
                title="聊天截图"
                sandbox="allow-same-origin"
                scrolling="no"
                tabIndex={-1}
                srcDoc={html}
                onLoad={loaded}
                style={{ width, height: full, transform: `scale(${scale})` }}
            />
        </div>
    );
}

const stop = (e: SyntheticEvent) => e.stopPropagation();

export function ChatShotCard({ message, userName = "你", renderMessage }: Props) {
    const source = useRef<HTMLDivElement>(null);
    const [room, setRoom] = useState<HTMLElement | null>(null);
    const [snap, setSnap] = useState<{ html: string; width: number; height: number } | null>(null);
    const [open, setOpen] = useState(false);
    const [page, setPage] = useState<HTMLElement | null>(null);
    const [png, setPng] = useState<{ blob: Blob; url: string } | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const shot = message.mediaData?.shotQuery ? realShot(message, userName) : writtenShot(message);
    const headKey = JSON.stringify([shot.title, shot.avatars, shot.group]);
    useEffect(() => () => { if (png) URL.revokeObjectURL(png.url); }, [png]);

    useEffect(() => {
        const el = source.current;
        const chatRoom = el?.closest<HTMLElement>(".chat-room-wrapper");
        if (!el || !chatRoom) return;
        setRoom(chatRoom);
        let timer = 0;
        const [name, avatars, group] = JSON.parse(headKey) as [string, ShotHead["avatars"], boolean];
        const take = () => {
            window.clearTimeout(timer);
            timer = window.setTimeout(() => {
                if (!chatRoom.clientWidth || !chatRoom.clientHeight) return;
                const html = buildShotDoc(chatRoom, el.innerHTML, { name, avatars, group });
                setSnap(prev => prev?.html === html ? prev : { html, width: chatRoom.clientWidth, height: chatRoom.clientHeight });
            }, 250);
        };
        take();
        // 图片异步加载完、切换日夜间或外观时重拍
        const observer = new MutationObserver(take);
        observer.observe(el, { childList: true, subtree: true, attributes: true, characterData: true });
        observer.observe(chatRoom, { attributes: true, attributeFilter: ["class", "style", "data-scheme", "data-bubble-custom", "data-has-bg-image"] });
        return () => { observer.disconnect(); window.clearTimeout(timer); };
    }, [headKey]);

    const close = () => { setOpen(false); setPng(null); setPage(null); setError(""); };

    // 分两步：先生成再点保存。iOS 的系统分享要求紧跟一次点击，生成耗时会让它失效
    const generate = async () => {
        if (!page || busy) return;
        setBusy(true);
        setError("");
        try {
            const blob = await domToPng(page);
            setPng({ blob, url: URL.createObjectURL(blob) });
        } catch (err) {
            console.error("[chat-shot] export failed", err);
            setError("生成图片失败，可以改用手机自带的截屏");
        } finally {
            setBusy(false);
        }
    };

    const save = () => {
        if (!png) return;
        setError("");
        downloadFile(png.blob, `聊天截图-${message.createdAt.slice(0, 19).replace(/[T:]/g, "-")}.png`)
            .catch(() => setError("没能打开系统保存，试试长按图片保存"));
    };

    return (<>
        <div className="cs-shot" role="button" tabIndex={0} aria-label={`查看${shot.title}的聊天截图`} onClick={() => setOpen(true)}>
            {shot.rows.length === 0 ? <div className="cs-empty">这段记录已经找不到了</div>
                : snap ? <Screen {...snap} maxWidth={230} maxHeight={480} />
                    : <div className="cs-empty">截图加载中…</div>}
            {/* 隐藏的消息源：让图片、表情等照常加载，再复制进截图 */}
            <div ref={source} hidden><ShotRows shot={shot} createdAt={message.createdAt} renderMessage={renderMessage} /></div>
        </div>
        {open && room && snap && createPortal(
            <div className="cs-mask" onClick={e => { stop(e); close(); }} onPointerDown={stop} onTouchStart={stop} onTouchMove={stop} onTouchEnd={stop}>
                <div className="cs-full" onClick={stop}>
                    <div className="cs-scroll">
                        {/* 生成图片后 iframe 仍保留尺寸，只是换成图片显示 */}
                        {png
                            ? <img className="cs-preview" src={png.url} alt={`${shot.title}的聊天截图`} />
                            : <Screen {...snap} maxWidth={Math.min(420, window.innerWidth - 32)} onReady={setPage} />}
                    </div>
                    {error && <p className="cs-error">{error}</p>}
                    <div className="cs-actions">
                        {png
                            ? <button type="button" onClick={save}>保存图片</button>
                            : <button type="button" onClick={generate} disabled={busy || !page || shot.rows.length === 0}>{busy ? "生成中…" : "生成 PNG"}</button>}
                        <button type="button" onClick={close}>关闭</button>
                    </div>
                </div>
            </div>, room)}
    </>);
}
