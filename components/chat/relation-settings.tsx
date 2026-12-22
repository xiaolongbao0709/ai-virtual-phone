"use client";

import { useEffect, useState } from "react";
import { Toggle } from "@/components/ui/form";
import { getRelation, RELATION_EVENT, setRelation, type Relation } from "@/lib/relationship";

const FIELDS: [Exclude<keyof Relation, "allowCharEdit">, string, string][] = [
    ["charView", "角色认为的关系", "如：暧昧对象"],
    ["userView", "我认为的关系", "如：好朋友"],
    ["charCallsMe", "角色平常称呼我", "如：小朋友"],
    ["iCallChar", "我平常称呼角色", "如：学长"],
];

export function RelationSettings({ characterId }: { characterId: string }) {
    const [value, setValue] = useState(() => getRelation(characterId));
    useEffect(() => {
        const refresh = () => setValue(getRelation(characterId));
        refresh();
        window.addEventListener(RELATION_EVENT, refresh);
        return () => window.removeEventListener(RELATION_EVENT, refresh);
    }, [characterId]);
    const save = (patch: Partial<Relation>) => setValue(setRelation(characterId, patch));

    return (<>
        <p className="cs-label">关系与称呼</p>
        <div className="menu-group">
            {FIELDS.map(([key, label, hint]) => (
                <label key={key} className="menu-item">
                    <div className="menu-label-group"><span className="menu-label">{label}</span></div>
                    <div className="menu-right">
                        <input className="bg-transparent text-right outline-none w-[140px]" maxLength={20} placeholder={hint}
                            value={value[key]} onChange={e => save({ [key]: e.target.value })} />
                    </div>
                </label>
            ))}
            <div className="menu-item">
                <div className="menu-label-group">
                    <span className="menu-label">允许角色自己修改</span>
                    <span className="menu-desc">可改它认为的关系和对你的称呼，改了会在聊天室提示</span>
                </div>
                <div className="menu-right"><Toggle checked={value.allowCharEdit} onChange={v => save({ allowCharEdit: v })} /></div>
            </div>
        </div>
    </>);
}
