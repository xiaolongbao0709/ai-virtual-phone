"use client";
// 多选转发：选择会话弹层 + 聊天记录卡片
import { useState } from "react";
import { createPortal } from "react-dom";
import { loadCharacters } from "@/lib/character-storage";
import { loadChatSessions, type ChatMessage } from "@/lib/chat-storage";
import "./chat-record.css";

export function ForwardSheet({ onPick, onClose }: { onPick: (sessionId: string) => void; onClose: () => void }) {
    const chars = loadCharacters();
    return (
        <div className="cr-mask" onClick={onClose}>
            <div className="cr-sheet" onClick={e => e.stopPropagation()}>
                <strong>转发给</strong>
                {loadChatSessions().map(s => {
                    const c = chars.find(x => x.id === s.contactId);
                    const name = s.isGroup ? s.groupName || "群聊" : s.alias || c?.name || "未命名";
                    return (
                        <button key={s.id} onClick={() => onPick(s.id)}>
                            {c?.avatar && !s.isGroup ? <img src={c.avatar} alt="" /> : <i>{name.slice(0, 1)}</i>}
                            {name}
                        </button>
                    );
                })}
            </div>
        </div>
    );
}

export function ChatRecordCard({ message }: { message: ChatMessage }) {
    const [open, setOpen] = useState(false);
    const items = message.mediaData?.recordItems || [];
    const title = message.mediaData?.recordTitle || "聊天记录";
    return (<>
        <div className="cr-card" role="button" tabIndex={0} onClick={() => setOpen(true)}>
            <b>{title}</b>
            {items.slice(0, 3).map((it, i) => <span key={i}>{it.name}：{it.text}</span>)}
            <small>聊天记录（{items.length}条）</small>
        </div>
        {open && createPortal(
            <div className="cr-mask" onClick={e => { e.stopPropagation(); setOpen(false); }} onPointerDown={e => e.stopPropagation()}>
                <div className="cr-sheet" onClick={e => e.stopPropagation()}>
                    <strong>{title}</strong>
                    {items.map((it, i) => <p key={i}><small>{it.name}</small>{it.text}</p>)}
                    <button onClick={() => setOpen(false)}>关闭</button>
                </div>
            </div>, document.body)}
    </>);
}
