"use client";

import { useEffect, useState } from "react";
import { loadCharacters } from "@/lib/character-storage";
import { loadWishes, scanWishes, updateWish, type Wish } from "@/lib/wishlist";
import { setReminder } from "@/lib/promise-remind";
import { getDevice } from "@/lib/device";

const localInput = (t: number) => new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/** 时间 + “提醒我”按钮，弹窗和心愿单共用 */
export function ReminderControls({ wish, onDone }: { wish: Wish; onDone: (message: string) => void }) {
    const [value, setValue] = useState(() => localInput(wish.when && wish.when > Date.now() ? wish.when : new Date().setHours(24 + 20, 0, 0, 0)));
    const [error, setError] = useState("");
    const set = async () => {
        const when = new Date(value).getTime();
        if (!(when > Date.now())) { setError("请选一个将来的时间"); return; }
        updateWish(wish.id, { when, asked: true });
        try {
            const result = await setReminder(wish.characterId, wish.text, when);
            updateWish(wish.id, { wakeId: result.wakeId });
            onDone(result.offline ? `提醒已设好；关掉应用时可能收不到：${result.offline}` : "提醒已设好");
        } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    };
    return (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", margin: "8px 0" }}>
            <input type="datetime-local" aria-label="提醒时间" className="ui-input" value={value} onChange={e => setValue(e.target.value)} />
            <button type="button" className="ui-btn ui-btn-action" onClick={() => void set()}>提醒我</button>
            {/* 系统闹钟只认几点几分，所以只给 24 小时内的 */}
            {getDevice() && new Date(value).getTime() > Date.now() && new Date(value).getTime() < Date.now() + 86_400_000 && (
                <button type="button" className="ui-btn ui-btn-outline" onClick={() => {
                    const at = new Date(value);
                    getDevice()!.setAlarm({ hour: at.getHours(), minute: at.getMinutes(), message: wish.text })
                        .catch(e => setError(e instanceof Error ? e.message : String(e)));
                }}>同时设手机闹钟</button>
            )}
            {error && <span role="alert">{error}</span>}
        </div>
    );
}

/** 全局：聊天里认出约定后问一次要不要提醒 */
export function PromiseAsk() {
    const [wish, setWish] = useState<Wish>();
    useEffect(() => {
        const check = () => {
            scanWishes();
            setWish(loadWishes().find(w => w.when && w.when > Date.now() && !w.asked && !w.removed && !w.doneAt));
        };
        const timer = window.setInterval(check, 5000);
        return () => window.clearInterval(timer);
    }, []);
    if (!wish) return null;
    const name = loadCharacters().find(c => c.id === wish.characterId)?.name ?? "TA";
    const close = () => { updateWish(wish.id, { asked: true }); setWish(undefined); };
    return (
        <div role="dialog" aria-label="约定提醒" style={{ position: "fixed", left: 12, right: 12, bottom: "calc(env(safe-area-inset-bottom, 0px) + 80px)", zIndex: 9050, maxWidth: 420, margin: "0 auto", padding: 14, borderRadius: 18, background: "#2b2231", color: "#f8eff3", fontSize: 13, boxShadow: "0 8px 24px rgba(0,0,0,.3)" }}>
            <p>和{name}的约定：{wish.text}</p>
            <ReminderControls key={wish.id} wish={wish} onDone={() => setWish(undefined)} />
            <button type="button" onClick={close} style={{ opacity: .7 }}>不用提醒</button>
        </div>
    );
}
