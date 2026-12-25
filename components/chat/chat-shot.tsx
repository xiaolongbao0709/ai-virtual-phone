"use client";
// 聊天记录截图卡片：沿用聊天室同一套类名渲染，主题 / 气泡色 / 自定义 CSS / 壁纸自动生效
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import { loadCharacters } from "@/lib/character-storage";
import { loadChatMessages, loadChatSessions, type ChatMessage, type ChatSession } from "@/lib/chat-storage";
import { domToPng } from "@/lib/dom-to-png";
import { downloadFile } from "@/lib/download-utils";
import { parseAIResponse } from "@/lib/rich-message-parser";
import { ChatFallbackAvatar } from "./chat-fallback-avatar";
import "./chat-shot.css";

type Row = { msg: ChatMessage; me: boolean; name: string; avatar?: string | null; characterId?: string };
type Props = {
    message: ChatMessage;
    userName?: string;
    renderMessage: (msg: ChatMessage, characterId?: string) => ReactNode;
};

/** 按指令从真实记录里取一段；角色只能截自己参与的私聊和群聊 */
function realRows(message: ChatMessage, userName: string): { title: string; group: boolean; rows: Row[] } {
    const chars = loadCharacters();
    const sessions = loadChatSessions();
    const current = sessions.find(s => s.id === message.sessionId);
    const selfId = message.senderCharacterId || current?.contactId || "";
    const mine = sessions.filter(s => s.isGroup ? s.participantIds?.includes(selfId) : s.contactId === selfId);
    const query = message.mediaData?.shotQuery;
    const want = query?.session || "当前";
    const nameOf = (s: ChatSession) => s.isGroup ? s.groupName || "群聊" : userName;
    const target = want === "当前" ? current
        : want === "私聊" ? mine.find(s => !s.isGroup)
            : mine.find(s => nameOf(s) === want);
    if (!target) return { title: want, group: false, rows: [] };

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
        if (start < 0) return { title: nameOf(target), group: !!target.isGroup, rows: [] };
    }
    const picked = start >= 0 ? history.slice(start, start + count) : history.slice(-count);

    const rows = picked.map((m): Row => {
        if (m.role === "user") return { msg: m, me: false, name: userName };
        const id = m.senderCharacterId || target.contactId;
        const c = chars.find(x => x.id === id);
        return { msg: m, me: id === selfId, name: m.senderName || c?.name || "对方", avatar: c?.avatar, characterId: id };
    });
    return { title: nameOf(target), group: !!target.isGroup, rows };
}

/** 角色自己编写内容的截图（和别人的聊天等） */
function writtenRows(message: ChatMessage): { title: string; group: boolean; rows: Row[] } {
    const chars = loadCharacters();
    const selfId = message.senderCharacterId || loadChatSessions().find(s => s.id === message.sessionId)?.contactId;
    const self = chars.find(c => c.id === selfId);
    const items = message.mediaData?.shotItems || [];
    const others = new Set(items.filter(i => i.name !== "我").map(i => i.name));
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
    return { title: message.mediaData?.shotTitle || [...others][0] || "聊天记录", group: others.size > 1, rows };
}

const stop = (e: SyntheticEvent) => e.stopPropagation();

export function ChatShotCard({ message, userName = "你", renderMessage }: Props) {
    const ref = useRef<HTMLDivElement>(null);
    const [room, setRoom] = useState<Element | null>(null);
    const [wall, setWall] = useState<CSSProperties>({});
    const [open, setOpen] = useState(false);
    const [png, setPng] = useState<{ blob: Blob; url: string } | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const fullRef = useRef<HTMLDivElement>(null);
    useEffect(() => () => { if (png) URL.revokeObjectURL(png.url); }, [png]);
    const { title, group, rows } = message.mediaData?.shotQuery ? realRows(message, userName) : writtenRows(message);

    useEffect(() => {
        const el = ref.current?.closest(".chat-room-wrapper");
        if (!el) return;
        setRoom(el);
        const s = getComputedStyle(el);
        // 聊天室本身可能是透明底，向上找到实际看到的底色，否则导出的图没有背景
        let color = "";
        for (let node: Element | null = el; node && !color; node = node.parentElement) {
            const value = getComputedStyle(node).backgroundColor;
            if (value !== "transparent" && value !== "rgba(0, 0, 0, 0)") color = value;
        }
        setWall({
            backgroundColor: color || "#fff",
            backgroundImage: s.backgroundImage,
            backgroundSize: s.backgroundSize,
            backgroundPosition: s.backgroundPosition,
            backgroundRepeat: s.backgroundRepeat,
        });
    }, []);

    const close = () => { setOpen(false); setPng(null); setError(""); };

    // 分两步：先生成再点保存。iOS 的系统分享要求紧跟一次点击，生成耗时会让它失效
    const generate = async () => {
        const source = fullRef.current?.querySelector(".cs-screen");
        if (!source || !room || busy) return;
        setBusy(true);
        setError("");
        // 离屏放一份完整不滚动的副本，长记录也能整张导出
        const copy = source.cloneNode(true) as HTMLElement;
        copy.classList.add("cs-export");
        room.appendChild(copy);
        try {
            const blob = await domToPng(copy);
            setPng({ blob, url: URL.createObjectURL(blob) });
        } catch (err) {
            console.error("[chat-shot] export failed", err);
            setError("生成图片失败，可以改用手机自带的截屏");
        } finally {
            copy.remove();
            setBusy(false);
        }
    };

    const save = () => {
        if (!png) return;
        setError("");
        downloadFile(png.blob, `聊天截图-${message.createdAt.slice(0, 19).replace(/[T:]/g, "-")}.png`)
            .catch(() => setError("没能打开系统保存，试试长按图片保存"));
    };

    const screen = (
        <div className="cs-screen" style={wall}>
            <div className="cs-title">{title}</div>
            <div className="cs-list">
                {rows.length === 0 && <div className="cs-empty">这段记录已经找不到了</div>}
                {rows.map((row, i) => {
                    const role = row.me ? "user" : "assistant";
                    const tail = rows[i + 1]?.name !== row.name || rows[i + 1]?.me !== row.me;
                    const media = !!row.msg.mediaType && !["quote", "audio"].includes(row.msg.mediaType);
                    return (
                        <div key={row.msg.id} className="chat-msg-wrapper" data-role={role} {...(tail ? { "data-tail": "" } : {})}>
                            {!row.me && (
                                <div className="chat-msg-avatar flex flex-col items-center shrink-0">
                                    <div className="w-[40px] h-[40px] rounded-[20px] bg-[var(--c-input)] overflow-hidden">
                                        {row.avatar ? <img src={row.avatar} className="w-full h-full object-cover" alt="" /> : <ChatFallbackAvatar />}
                                    </div>
                                </div>
                            )}
                            <div className="chat-msg-content-wrap flex flex-col min-w-0">
                                {group && !row.me && <span className="chat-group-sender-name">{row.name}</span>}
                                <div
                                    className={`chat-bubble-role-${role} ${media ? "chat-bubble-media" : ""} rounded-md break-words relative`}
                                    data-ui={row.me ? "bubble-user" : "bubble-bot"}
                                >
                                    {/* 不嵌套渲染截图；其余类型复用聊天室自己的气泡 */}
                                    {row.msg.mediaType === "chat_screenshot" ? "[聊天记录截图]" : renderMessage(row.msg, row.characterId)}
                                </div>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );

    return (<>
        <div
            ref={ref}
            className="cs-shot"
            role="button"
            tabIndex={0}
            aria-label={`查看${title}的聊天截图`}
            onClick={() => setOpen(true)}
        >
            {screen}
        </div>
        {/* 挂回聊天室根节点，放大后美化样式依然命中 */}
        {open && room && createPortal(
            <div className="cs-mask" onClick={e => { stop(e); close(); }} onPointerDown={stop} onTouchStart={stop} onTouchMove={stop} onTouchEnd={stop}>
                <div className="cs-full" ref={fullRef} onClick={stop}>
                    {png ? <div className="cs-preview"><img src={png.url} alt={`${title}的聊天截图`} /></div> : screen}
                    {error && <p className="cs-error">{error}</p>}
                    <div className="cs-actions">
                        {png
                            ? <button type="button" onClick={save}>保存图片</button>
                            : <button type="button" onClick={generate} disabled={busy || rows.length === 0}>{busy ? "生成中…" : "生成 PNG"}</button>}
                        <button type="button" onClick={close}>关闭</button>
                    </div>
                </div>
            </div>, room)}
    </>);
}
