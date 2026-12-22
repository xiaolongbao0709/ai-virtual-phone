"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, Trash2 } from "lucide-react";
import { deleteMemoryEntry, loadMemoryEntries } from "@/lib/memory-storage";
import type { MemoryEntry } from "@/lib/memory-types";
import type { SmsSettings } from "@/lib/sms-context";

type Props = {
    characterId: string;
    name: string;
    settings: SmsSettings;
    onChange: (patch: Partial<SmsSettings>) => void;
    onSummarize: () => Promise<string>;
    onClose: () => void;
};

export function SmsSettingsPage({ characterId, name, settings, onChange, onSummarize, onClose }: Props) {
    const [entries, setEntries] = useState<MemoryEntry[]>([]);
    const [status, setStatus] = useState("");
    const [busy, setBusy] = useState(false);
    const load = () => loadMemoryEntries(characterId)
        .then(list => setEntries(list.filter(e => e.metadata?.from === "sms").reverse()))
        .catch(() => setStatus("读取记忆失败"));
    useEffect(() => { void load(); }, [characterId]);

    const toggle = (key: "useMemory" | "autoSummarize", label: string) => (
        <label className="sms-set-row">{label}<input type="checkbox" checked={settings[key]} onChange={e => onChange({ [key]: e.target.checked })} /></label>
    );
    const select = (key: "chatLog" | "context" | "every" | "shareToChat", label: string, values: number[]) => (
        <label className="sms-set-row">{label}
            <select value={settings[key]} onChange={e => onChange({ [key]: Number(e.target.value) })}>
                {values.map(v => <option key={v} value={v}>{v ? `${v} 条` : "不带入"}</option>)}
            </select>
        </label>
    );

    return (
        <div className="sms-set">
            <header>
                <button type="button" className="sms-glass sms-round" aria-label="返回" onClick={onClose}><ChevronLeft /></button>
                <b>{name} · 短信记忆</b>
            </header>
            <div className="sms-set-body">
                <p>回短信时</p>
                <section>
                    {toggle("useMemory", "带入核心记忆和长期记忆")}
                    {select("context", "最近短信", [10, 20, 30, 50, 100])}
                    {select("chatLog", "聊天软件里的对话", [0, 6, 12, 20, 40])}
                </section>
                <p>写入记忆</p>
                <section>
                    {toggle("autoSummarize", "自动总结短信到记忆库")}
                    {settings.autoSummarize && select("every", "每攒够", [4, 10, 20, 40, 80])}
                    {select("shareToChat", "聊天室里带上最近短信", [0, 5, 10, 20, 40])}
                    <button type="button" className="sms-set-row" disabled={busy} onClick={async () => {
                        setBusy(true); setStatus("总结中…");
                        setStatus(await onSummarize());
                        await load(); setBusy(false);
                    }}>立即总结</button>
                </section>
                {status && <p role="status">{status}</p>}
                <p>短信记忆（{entries.length}）</p>
                <section>
                    {entries.map(e => (
                        <div key={e.id} className="sms-set-row">
                            <span>{e.content}<small>{new Date(e.createdAt).toLocaleString("zh-CN")}</small></span>
                            <button type="button" aria-label="删除这条记忆" onClick={() => void deleteMemoryEntry(e.id).then(load)}><Trash2 size={18} /></button>
                        </div>
                    ))}
                    {!entries.length && <div className="sms-set-row">还没有</div>}
                </section>
            </div>
        </div>
    );
}
