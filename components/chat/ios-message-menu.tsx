"use client";
// 仿 iOS「信息」长按菜单
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ChatMessage } from "@/lib/chat-storage";
import { EmojiPanel, StickerPanel } from "./emoji-panel";
import { ArrowDownToLine, CheckCircle2, ChevronLeft, Download, Forward, Pencil, Puzzle, Quote, RotateCcw, Star, Trash2, Type, Undo2 } from "lucide-react";
import "./ios-message-menu.css";

const MORE_ICONS: Record<string, typeof Puzzle> = { "引用": Quote, "编辑": Pencil, "编辑回复": Pencil, "转文字": Type, "收藏语音": Star, "取消收藏": Star, "下载语音": Download, "多选": CheckCircle2, "转发": Forward, "撤回消息": Undo2, "重试以下": RotateCcw, "删除": Trash2, "删除以下": ArrowDownToLine };

export type IosMenuItem = { label: string; onClick: () => void; danger?: boolean };
type Props = {
    message: ChatMessage;
    messageId: string;
    characterIds: string[];
    onClose: () => void;
    system?: boolean; // 系统提示：只列操作，不带表情和贴纸
    onCopy: () => void;
    onTranslate: () => void;
    onSelectText: () => void;
    onReact: (emoji?: string) => void;
    onSticker: (sticker?: { name: string; url: string }) => void;
    more: IosMenuItem[];
};

const TAPBACKS = ["❤️", "👍", "👎", "😂", "‼️", "❓"];

const Icon = ({ d, children }: { d?: string; children?: ReactNode }) => (
    <svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        {d && <path d={d} />}{children}
    </svg>
);
const ICONS = {
    sticker: <Icon d="M4 11a8.5 8.5 0 0 1 7-8c1 5 4 8 10 9a9 9 0 0 1-10 8.500M11 3c5 .5 9.500 4.500 10 9"><circle cx="6" cy="18" r="5" fill="currentColor" stroke="none" /><path d="M6 15.500v5M3.500 18h5" stroke="#fff" /></Icon>,
    copy: <Icon d="M8 6V4a2 2 0 0 1 2-2h5l5 5v9a2 2 0 0 1-2 2h-2M14 2v4a2 2 0 0 0 2 2h4M5 6h5l5 5v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM9 6v4a2 2 0 0 0 2 2h4" />,
    translate: <Icon><path d="M13 9V5a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h1v3l4-3" /><path d="M11 9h9a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-1v3l-4-3h-4a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2z" fill="currentColor" /><text x="4" y="11" fontSize="8" fill="currentColor" stroke="none" fontWeight="700">A</text><text x="11.500" y="17.500" fontSize="8" fill="#fff" stroke="none">文</text></Icon>,
    select: <Icon d="M6 3v14a2 2 0 0 0 2 2h10M6 6h10a2 2 0 0 1 2 2v13"><circle cx="6" cy="3" r="1.800" fill="currentColor" /><circle cx="18" cy="21" r="1.800" fill="currentColor" /></Icon>,
    more: <Icon><circle cx="12" cy="12" r="10" />{[7.500, 12, 16.500].map(x => <circle key={x} cx={x} cy="12" r="1.200" fill="currentColor" stroke="none" />)}</Icon>,
};

export function MessageDecor({ message }: { message: ChatMessage }) {
    return (<>
        {(message.reaction || message.aiReaction) && <span className="ios-reaction-badge" data-heart={/^(❤️|♥️|❤)$/.test(`${message.reaction || ""}${message.aiReaction || ""}`) || undefined} data-role={message.role}>{message.reaction}{message.aiReaction}</span>}
        {[message.attachedSticker, message.aiSticker].map((s, i) => s && <img key={i} className="ios-attached-sticker" data-role={message.role} style={i ? { marginBottom: 30 } : undefined} src={s.url} alt={s.name} />)}
    </>);
}

export function IosMessageMenu(p: Props) {
    const [view, setView] = useState<"main" | "more" | "react" | "emoji" | "sticker">("main");
    const rootRef = useRef<HTMLDivElement>(null);
    const stageRef = useRef<HTMLDivElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const bubbleRef = useRef<HTMLDivElement>(null);
    const armed = useRef(false); // 防止长按松手时立刻关闭
    const mine = p.message.role === "user";

    useLayoutEffect(() => {
        const root = rootRef.current, stage = stageRef.current, holder = bubbleRef.current;
        // 只在当前聊天室里找气泡：隐藏着的小聊天窗口可能有同一条消息，量出来宽高全是 0，气泡会被挤成竖长条
        const scope: ParentNode = root?.closest(".chat-room-wrapper") ?? document;
        const source = scope.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(p.messageId)}"]`);
        if (!source || !root || !stage || !holder) return;
        const r = source.getBoundingClientRect();
        if (!holder.firstChild) {
            const clone = source.cloneNode(true) as HTMLElement;
            clone.removeAttribute("data-msg-id");
            // 气泡原本的百分比 max-width 在这里会按自身宽度再缩一次，导致换行和截断
            clone.style.setProperty("width", `${r.width}px`, "important");
            clone.style.setProperty("max-width", "none", "important");
            clone.style.setProperty("margin", "0", "important");
            holder.appendChild(clone);
        }
        const H = root.clientHeight, W = root.clientWidth;
        const panelH = panelRef.current?.offsetHeight ?? 260;
        // 菜单层不一定从屏幕左上角开始，换算成层内坐标
        const base = root.getBoundingClientRect();
        const top = r.top - base.top, left = r.left - base.left;
        holder.style.width = `${r.width}px`;
        holder.style.maxHeight = "none";
        delete holder.dataset.scroll;
        const fullH = holder.offsetHeight; // 按复制出来的实际高度算
        const shownH = Math.min(fullH, Math.max(80, H - panelH - 140));
        if (shownH < fullH) { holder.style.maxHeight = `${shownH}px`; holder.dataset.scroll = ""; }
        stage.style.top = `${Math.max(70, Math.min(top, H - shownH - panelH - 40))}px`;
        stage.style.left = `${left}px`;
        stage.style.width = `${r.width}px`;
        const panel = panelRef.current;
        if (panel) {
            const want = mine ? left + r.width - panel.offsetWidth : left;
            panel.style.marginLeft = `${Math.max(10, Math.min(want, W - panel.offsetWidth - 10)) - left}px`;
        }
        // 气泡太宽时，把表情按钮收回屏幕内并挪到气泡上方
        const trigger = root.querySelector<HTMLElement>(".ios-react-trigger");
        if (trigger) {
            const over = mine ? 55 - left : left + r.width + 55 - W;
            trigger.style[mine ? "left" : "right"] = over > 0 ? `${-49 + over}px` : "";
            trigger.style.top = over > 0 ? "-44px" : "";
        }
    }, [view, p.messageId, mine]);

    const run = (fn: () => void) => () => { fn(); p.onClose(); };
    const row = (label: string, onClick: () => void, icon?: ReactNode, danger?: boolean) => (
        <button key={label} className="ios-menu-row" data-danger={danger || undefined} onClick={onClick}>
            <span className="ios-menu-icon">{icon}</span>{label}
        </button>
    );

    return (
        <div ref={rootRef} className="ios-menu-overlay" data-role={p.message.role}
            onPointerDown={e => { e.stopPropagation(); armed.current = e.target === e.currentTarget; }}
            onClick={e => { e.stopPropagation(); if (armed.current && e.target === e.currentTarget) p.onClose(); }}
            onContextMenu={e => { e.preventDefault(); e.stopPropagation(); }}>
            <div ref={stageRef} className="ios-menu-stage">
                {(view === "react" || view === "emoji") && (
                    <div className="ios-tapbacks">
                        {TAPBACKS.map(e => <button key={e} data-on={p.message.reaction === e || undefined} onClick={run(() => p.onReact(p.message.reaction === e ? undefined : e))}>{e}</button>)}
                        <button onClick={() => setView("emoji")}>＋</button>
                    </div>
                )}
                <div className="ios-menu-bubble">
                    <div ref={bubbleRef} className="chat-msg-wrapper ios-menu-clone" data-role={p.message.role} data-tail="" />
                    {!p.system && <button className="ios-react-trigger" aria-label="表情回应" onClick={() => setView("react")}>
                        <Icon><circle cx="12" cy="12" r="10" /><path d="M7 13.500c1 5 9 5 10 0z" /><circle cx="9" cy="9" r="1" fill="currentColor" /><circle cx="15" cy="9" r="1" fill="currentColor" /></Icon>
                    </button>}
                </div>
                <div ref={panelRef} className={view === "emoji" || view === "sticker" ? "ios-menu ios-menu-wide" : "ios-menu"}>
                    {p.system && p.more.map(a => row(a.label, run(a.onClick), null, a.danger))}
                    {!p.system && (view === "main" || view === "react") && (<>
                        {row("附加贴纸", () => setView("sticker"), ICONS.sticker)}
                        <hr />
                        {row("拷贝", run(p.onCopy), ICONS.copy)}
                        {row("翻译", run(p.onTranslate), ICONS.translate)}
                        {row("选择", run(p.onSelectText), ICONS.select)}
                        {row("更多…", () => setView("more"), ICONS.more)}
                    </>)}
                    {view === "more" && (<>
                        {row("返回", () => setView("main"), <ChevronLeft size={22} strokeWidth={1.7} />)}
                        <hr />
                        {p.more.map(item => {
                            const ItemIcon = MORE_ICONS[item.label] || Puzzle;
                            return row(item.label, run(item.onClick), <ItemIcon size={21} strokeWidth={1.7} />, item.danger);
                        })}
                    </>)}
                    {view === "emoji" && <EmojiPanel onSelect={e => run(() => p.onReact(e))()} />}
                    {view === "sticker" && (<>
                        {p.message.attachedSticker && row("移除贴纸", run(() => p.onSticker(undefined)), null, true)}
                        <StickerPanel characterIds={p.characterIds} onSend={(name, url) => { if (url) run(() => p.onSticker({ name, url }))(); }} />
                    </>)}
                </div>
            </div>
        </div>
    );
}
