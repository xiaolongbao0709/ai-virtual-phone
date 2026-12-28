"use client";

import { useEffect, useState } from "react";
import { act, loadPet, petLevel, petTitle, savePet, type PetAction } from "@/lib/pet-game";
import { boundPartner, petLines, syncIdentity, writePetLines } from "@/lib/pet-desktop";
import { PetBinding } from "./pet-binding";

/** 桌宠面板顶部的养成条 */
export function PetCare() {
    const [pet, setPet] = useState(() => loadPet());
    const [open, setOpen] = useState(false);
    const [say, setSay] = useState("");
    const [name, setName] = useState(() => boundPartner()?.character.name ?? "");
    const [writing, setWriting] = useState("");
    const prepare = () => {
        if (!boundPartner() || petLines()) return;
        setWriting("TA 正在想台词…");
        writePetLines().then(() => setWriting(""), e => setWriting(`台词没写成：${e instanceof Error ? e.message : String(e)}`));
    };
    // 之前就绑定过、或角色资料改过时，打开面板补一次
    useEffect(syncIdentity, []);
    // 展开养成时补写缺的台词
    useEffect(() => { if (open) prepare(); }, [open, name]);
    const run = (action: PetAction) => {
        const result = act(loadPet(), action);
        savePet(result.pet);
        setPet(result.pet);
        // 绑定了角色就只用 TA 写的话
        const line = petLines()?.[result.kind];
        const hand = result.hand ? `（TA 出${result.hand}）` : "";
        setSay(boundPartner() ? `${hand}${line ?? "……"}` : result.say);
        if (!line) prepare();
    };
    const level = petLevel(pet.xp);
    const button = { flex: 1, padding: "6px 0", borderRadius: 10, border: "1px solid rgba(128,128,128,.3)" } as const;
    const need = pet.fullness < 30 ? "肚子饿了" : pet.mood < 30 ? "想你陪陪" : "状态不错";

    return (
        <div style={{ padding: "4px 12px 8px", fontSize: 12 }}>
            <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} style={{ display: "flex", justifyContent: "space-between", width: "100%" }}>
                <span>{name && `${name} · `}Lv.{level} {petTitle(level)} · {need}</span>
                <span>{open ? "收起" : "养成"}</span>
            </button>
            {open && <>
                {([["饱食", pet.fullness], ["心情", pet.mood]] as const).map(([label, value]) => (
                    <label key={label} style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6 }}>{label}
                        <progress max={100} value={value} style={{ flex: 1, height: 8 }} />
                    </label>
                ))}
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                    <button type="button" style={button} onClick={() => run("feed")}>喂食</button>
                    <button type="button" style={button} onClick={() => run("pat")}>摸摸</button>
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
                    <button type="button" style={button} onClick={() => run("rock")}>石头</button>
                    <button type="button" style={button} onClick={() => run("scissors")}>剪刀</button>
                    <button type="button" style={button} onClick={() => run("paper")}>布</button>
                </div>
                <p role="status" style={{ marginTop: 6, minHeight: 18 }}>{say || writing}</p>
                {say && writing && <p style={{ opacity: .6 }}>{writing}</p>}
                <PetBinding onBound={next => { setName(next); setSay(""); setWriting(""); }} />
            </>}
        </div>
    );
}
