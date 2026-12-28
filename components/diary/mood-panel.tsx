"use client";

import { useState } from "react";
import { loadCharacters } from "@/lib/character-storage";
import { angryMoods, calmSulk } from "@/lib/sulk";
import { loadReplyRules, removeReplyRule } from "@/lib/reply-rules";

/** 谁在生气、因为哪句话，以及每个角色记住的意见 */
export function MoodPanel() {
    const [, setVersion] = useState(0);
    const characters = loadCharacters();
    const nameOf = (id: string) => characters.find(c => c.id === id)?.name ?? "已删除的角色";
    const refresh = () => setVersion(v => v + 1);
    const angry = angryMoods();
    const rules = Object.entries(loadReplyRules()).flatMap(([id, list]) => list.map(rule => ({ id, rule })));
    const row = { display: "flex", alignItems: "center", gap: 10, padding: "8px 0" } as const;
    const text = { flex: 1, minWidth: 0, wordBreak: "break-word" } as const;
    const button = { flex: "none", padding: "4px 12px", borderRadius: 99, border: "1px solid rgba(128,128,128,.35)" } as const;

    return (
        <>
            {angry.map(m => (
                <div key={m.characterId} style={row}>
                    <span style={text}><b>{nameOf(m.characterId)}</b>{m.anger > 50 ? "正在生气" : "还有点别扭"}{m.text && <small>因为你说：{m.text}</small>}</span>
                    <button type="button" style={button} onClick={() => { calmSulk(m.characterId); refresh(); }}>哄好</button>
                </div>
            ))}
            {rules.length > 0 && <p style={{ marginTop: 12 }}><b>记住的意见</b></p>}
            {rules.map(({ id, rule }) => (
                <div key={`${id}:${rule}`} style={row}>
                    <span style={text}>{nameOf(id)}：{rule}</span>
                    <button type="button" style={button} onClick={() => { removeReplyRule(id, rule); refresh(); }}>删除</button>
                </div>
            ))}
        </>
    );
}
