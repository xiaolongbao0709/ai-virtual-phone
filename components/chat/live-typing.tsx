"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { kvGet, kvSet } from "@/lib/kv-db";
import { createPortal } from "react-dom";
import { pinyin } from "pinyin-pro";
import { loadCharacters } from "@/lib/character-storage";
import { loadChatMessages, loadChatSessions, pushChatMessage } from "@/lib/chat-storage";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { replyInChat } from "@/lib/companion";
import { askCharacter, recentChat } from "@/lib/character-voice";
import { cleanDraft, endCapture, loadDrafts, saveDrafts, startCapture } from "@/lib/live-draft";
import "./live-typing.css";

const NOTE = "（系统提示：现在是实时打字模式，对方看着你一个字一个字打出来。回复简短、口语化，只发文字消息。对方能看到你的草稿：把你打出来又删掉的话写在 ~~ ~~ 里，放在改口后的话前面，比如：~~我等你好久了~~刚忙完？删掉的应该是你犹豫、嘴硬或没好意思说的话，每次回复有一两处即可。）";
const HAN = /[\u4e00-\u9fff]/;
const PREFS_KEY = "live-typing-prefs-v1";
const SPEEDS = [["慢", 1.6], ["常速", 1], ["快", 0.5]] as const;
const loadPrefs = (): { sound: boolean; watching: boolean; speed: number } =>
    ({ sound: true, watching: true, speed: 1, ...JSON.parse(kvGet(PREFS_KEY) || "{}") });

export function LiveTyping({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
    const [character] = useState(() => loadCharacters().find(c => c.id === loadChatSessions().find(s => s.id === sessionId)?.contactId));
    const [me] = useState(() => resolveUserIdentity(character?.id, "chat"));
    const [messages, setMessages] = useState(() => loadChatMessages(sessionId));
    const [draft, setDraft] = useState("");
    const [shown, setShown] = useState(() => loadChatMessages(sessionId).filter(m => m.role === "assistant" && !m.mediaType && m.content).at(-1)?.content ?? "");
    const [composing, setComposing] = useState("");
    const [phase, setPhase] = useState<"idle" | "waiting" | "typing">("idle");
    const [prefs] = useState(loadPrefs);
    const [sound, setSound] = useState(prefs.sound);
    const [speed, setSpeed] = useState(prefs.speed);
    const speedRef = useRef(prefs.speed);
    const [viewport, setViewport] = useState<{ height: number; top: number; compact: boolean } | null>(null);
    const stage = useRef<HTMLDivElement>(null);
    const [error, setError] = useState("");
    const [history, setHistory] = useState<"user" | "assistant" | null>(null);
    const run = useRef(0);
    const soundOn = useRef(prefs.sound);
    const audio = useRef<AudioContext | null>(null);
    const final = useRef("");
    const [ghosts, setGhosts] = useState<string[]>([]); // 这次回复里删掉过的话

    // ── TA 看得见打字过程 ──
    const [watching, setWatching] = useState(prefs.watching);
    const composingIme = useRef(false);
    const latest = useRef("");          // 输入框当前内容
    const committed = useRef("");       // 上一次上屏的内容
    const beforeDelete = useRef<string | null>(null); // 这轮删改开始前的内容
    const edits = useRef<string[]>([]); // 本条消息里删改过什么
    const pauseTimer = useRef<number>(undefined);
    const hesitateTimer = useRef<number>(undefined);
    const lastReact = useRef(0);
    const busy = useRef(false);

    useEffect(() => {
        soundOn.current = sound;
        speedRef.current = speed;
        kvSet(PREFS_KEY, JSON.stringify({ sound, watching, speed }));
    }, [sound, speed, watching]);

    const clearTimers = () => { window.clearTimeout(pauseTimer.current); window.clearTimeout(hesitateTimer.current); };

    const commit = (value: string) => {
        const previous = committed.current;
        let head = 0, tail = 0;
        while (head < previous.length && previous[head] === value[head]) head++;
        while (tail < previous.length - head && tail < value.length - head && previous[previous.length - 1 - tail] === value[value.length - 1 - tail]) tail++;
        if (previous.length - head - tail > 0) beforeDelete.current ??= previous;
        committed.current = value;
    };

    /** 停手时把这一轮删改记下来；返回新记录的那条 */
    const settleEdit = () => {
        const before = beforeDelete.current;
        beforeDelete.current = null;
        const after = committed.current;
        // 只删一两个字多半是打错，不算
        let same = 0;
        while (before && same < before.length && before[same] === after[same]) same++;
        if (!before || before === after || before.length - same < 2) return "";
        const note = after ? `打了「${before}」，又改成「${after}」` : `打了「${before}」，然后全删了`;
        edits.current = [...edits.current, note].slice(-5);
        return note;
    };

    // 跟着可视区域走，键盘弹出时不被挡住
    useEffect(() => {
        const view = window.visualViewport;
        if (!view) return;
        const full = view.height;
        const fit = () => setViewport({ height: view.height, top: view.offsetTop, compact: view.height < full * 0.75 });
        view.addEventListener("resize", fit);
        view.addEventListener("scroll", fit);
        return () => { view.removeEventListener("resize", fit); view.removeEventListener("scroll", fit); };
    }, []);
    useEffect(() => () => { run.current++; clearTimers(); void audio.current?.close(); }, []);

    const click = () => {
        const ctx = audio.current;
        if (!ctx || !soundOn.current) return;
        const osc = ctx.createOscillator(), gain = ctx.createGain();
        osc.type = "square";
        osc.frequency.value = 1400 + Math.random() * 500;
        gain.gain.setValueAtTime(0.025, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.03);
        osc.connect(gain).connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.03);
    };

    // 模拟输入法：先逐个敲拼音，再整词上屏
    const type = useCallback(async (lines: string[]) => {
        const id = ++run.current;
        const wait = (ms: number) => new Promise<boolean>(r => setTimeout(() => r(id === run.current), ms * speedRef.current));
        final.current = cleanDraft(lines.at(-1) ?? "") || "……";
        setPhase("typing");
        setGhosts([]);
        for (const line of lines) {
            let done = "";
            setShown("");
            // 奇数段是 ~~删掉的草稿~~
            for (const [index, segment] of line.split(/~~([\s\S]+?)~~/).entries()) {
                const before = done;
                for (const piece of segment.match(/[\u4e00-\u9fff]{1,2}|[\s\S]/g) ?? []) {
                    if (HAN.test(piece)) {
                        const letters = pinyin(piece, { toneType: "none", type: "array" }).join("");
                        for (let i = 1; i <= letters.length; i++) {
                            setComposing(letters.slice(0, i));
                            click();
                            if (!await wait(55 + Math.random() * 60)) return;
                        }
                    } else click();
                    done += piece;
                    setComposing("");
                    setShown(done);
                    if (!await wait(/[，。！？,.!?…]/.test(piece) ? 420 : 140)) return;
                }
                if (index % 2 === 0 || !segment) continue;
                if (!await wait(900)) return;
                while (done.length > before.length) {
                    done = done.slice(0, -1);
                    setShown(done);
                    click();
                    if (!await wait(70)) return;
                }
                setGhosts(list => [...list, segment].slice(-3));
                if (!await wait(500)) return;
            }
            if (!await wait(1300)) return;
        }
        setPhase("idle");
    }, []);

    /** 没发送时 TA 的即时反应 */
    const react = async (what: string) => {
        if (!character || busy.current || Date.now() - lastReact.current < 15_000) return;
        busy.current = true;
        lastReact.current = Date.now();
        const id = run.current;
        setError("");
        setPhase("waiting");
        try {
            const text = (await askCharacter(character,
                "你和对方在双屏打字，能实时看到 TA 的打字框。根据刚才看到的动静，按你的性格马上说一两句，口语、简短，可以追问或调侃。对方还没发送，不要当成正式消息。觉得没必要开口就只回复“无”。如果有打了又删掉的话，写在 ~~ ~~ 里放在最终的话前面。",
                `最近的聊天：\n${recentChat(character.id)}\n刚刚看到：${what}`)).trim();
            if (id !== run.current) return;
            if (!text || /^无[。.]?$/.test(text)) { setPhase("idle"); return; }
            const message = pushChatMessage({ sessionId, role: "assistant", content: cleanDraft(text) || "……" });
            saveDrafts(message.id, text);
            setMessages(loadChatMessages(sessionId));
            await type(text.split("\n").map(l => l.trim()).filter(Boolean));
        } catch (e) {
            if (id !== run.current) return;
            setError(e instanceof Error ? e.message : String(e));
            setPhase("idle");
        } finally { busy.current = false; }
    };

    const watch = (value: string) => {
        setDraft(value);
        latest.current = value;
        if (!composingIme.current) commit(value);
        clearTimers();
        pauseTimer.current = window.setTimeout(() => {
            commit(latest.current);
            const edit = settleEdit();
            if (!watching) return;
            if (edit) void react(`对方${edit}`);
            else if (latest.current.trim().length >= 2) {
                hesitateTimer.current = window.setTimeout(() => void react(`对方打了「${latest.current}」，停了很久一直没发`), 7000);
            }
        }, 2500);
    };

    /** 重播一条 TA 的消息，连同删掉的草稿 */
    const replay = async (id: string, content: string) => {
        if (busy.current || phase !== "idle") return;
        busy.current = true;
        setHistory(null);
        setError("");
        audio.current ??= new AudioContext();
        const drafts = (loadDrafts()[id] ?? []).map(d => `~~${d}~~`).join("");
        try { await type([drafts + content]); }
        finally { busy.current = false; }
    };

    // 长消息打到下面时自动跟随
    useEffect(() => { if (stage.current) stage.current.scrollTop = stage.current.scrollHeight; }, [shown, composing, ghosts]);

    const skip = () => { run.current++; setComposing(""); setShown(final.current); setPhase("idle"); };

    const send = async () => {
        const content = draft.trim();
        if (!content || phase !== "idle" || busy.current) return;
        busy.current = true;
        clearTimers();
        commit(draft);
        settleEdit();
        const seen = watching && edits.current.length ? `\n（你刚才看到对方在发送前：${edits.current.join("；")}。可以自然地提起。）` : "";
        edits.current = [];
        latest.current = committed.current = "";
        audio.current ??= new AudioContext();
        setDraft("");
        setError("");
        setPhase("waiting");
        setGhosts([]);
        try {
            pushChatMessage({ sessionId, role: "user", content });
            setMessages(loadChatMessages(sessionId));
            startCapture(sessionId);
            let reply = "", raw: string[] = [];
            try { reply = await replyInChat(sessionId, NOTE + seen); }
            finally { raw = endCapture(); }
            setMessages(loadChatMessages(sessionId));
            await type((raw.length ? raw : [reply]).flatMap(r => r.split("\n")).map(l => l.trim()).filter(Boolean));
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
            setPhase("idle");
        } finally { busy.current = false; }
    };

    const texts = (role: "user" | "assistant") => messages.filter(m => m.role === role && !m.mediaType && m.content);
    const face = (src: string | null | undefined, name: string) => src ? <img src={src} alt="" /> : <span className="lt-face">{name.slice(0, 1)}</span>;
    const historyList = (role: "user" | "assistant") => history === role && (
        <div className="lt-history">
            <button type="button" onClick={() => setHistory(null)}>× 收起{role === "assistant" ? "（点一条可重播）" : ""}</button>
            {texts(role).slice(-50).reverse().map(m => (
                <button type="button" key={m.id} onClick={() => role === "assistant" ? void replay(m.id, m.content) : setHistory(null)}>
                    {loadDrafts()[m.id]?.map((g, i) => <del key={i} className="lt-ghost">{g}</del>)}{m.content}
                </button>
            ))}
        </div>
    );
    const taName = character?.name ?? "TA";
    const myName = me?.name || "我";

    return createPortal(
        <div className={`lt${viewport?.compact ? " compact" : ""}`} role="dialog" aria-label="实时打字" style={viewport ? { height: viewport.height, top: viewport.top, bottom: "auto" } : undefined}>
            <header className="lt-head">
                <button type="button" aria-label="返回" onClick={onClose}>‹</button>
                <div><h2>双屏打字</h2><small>{phase === "idle" ? "LIVE" : "回复中"}</small></div>
                <button type="button" aria-label={sound ? "关闭打字声" : "打开打字声"} aria-pressed={sound} style={{ fontSize: 13 }} onClick={() => setSound(!sound)}>{sound ? "声 开" : "声 关"}</button>
            </header>

            <div className="lt-tools">
                {SPEEDS.map(([label, value]) => <button key={label} type="button" aria-pressed={speed === value} onClick={() => setSpeed(value)}>{label}</button>)}
            </div>

            <section className="lt-card">
                <div className="lt-who">
                    {face(character?.avatar, taName)}
                    <div><b>{taName}</b><small>{phase === "typing" ? "输入中" : phase === "waiting" ? "正在想" : "在线"}</small></div>
                    <span className="lt-no">01 / TA</span>
                    {phase === "typing" && <button type="button" className="lt-pill" onClick={skip}>跳过</button>}
                </div>
                <div className="lt-stage" aria-live="polite" ref={stage}>
                    <p>{ghosts.map((g, i) => <del key={i} className="lt-ghost">{g}</del>)}{error ? <span style={{ fontSize: 14 }}>{error}</span> : <>{shown}<span className="lt-pinyin">{composing}</span>{phase !== "idle" && <span className="lt-caret" />}</>}</p>
                </div>
                <div className="lt-foot">
                    <span>TA 的消息 · {texts("assistant").length}</span>
                    <button type="button" className="lt-last" onClick={() => setHistory("assistant")}>{texts("assistant").at(-1)?.content ?? "还没有"}</button>
                </div>
                {historyList("assistant")}
            </section>

            <section className="lt-card me">
                <div className="lt-who">
                    {face(me?.avatarUrl, myName)}
                    <div><b>{myName}</b><small>{watching ? "TA 看得见你打字" : "我的打字框"}</small></div>
                    <span className="lt-no">02 / ME</span>
                    <button type="button" className="lt-pill" aria-pressed={watching} onClick={() => { clearTimers(); setWatching(!watching); }}>{watching ? "可见" : "不可见"}</button>
                </div>
                <textarea value={draft} placeholder="在这里打字…" onChange={e => watch(e.target.value)}
                    onCompositionStart={() => { composingIme.current = true; }}
                    onCompositionEnd={e => { composingIme.current = false; watch(e.currentTarget.value); }} />
                <div className="lt-foot">
                    <span>我的消息 · {texts("user").length}</span>
                    <button type="button" className="lt-last" onClick={() => setHistory("user")}>{texts("user").at(-1)?.content ?? "还没有"}</button>
                </div>
                <div className="lt-foot lt-actions" style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid #333" }}>
                    <span>{phase === "idle" ? "" : "TA 正在回复，可以先打字"}</span>
                    <button type="button" className="lt-send" disabled={!draft.trim() || phase !== "idle"} onClick={() => void send()}>发送</button>
                </div>
                {historyList("user")}
            </section>
        </div>,
        document.body,
    );
}
