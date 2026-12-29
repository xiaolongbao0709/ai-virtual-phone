"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { CallSttWarningDialog, hideCallSttWarningPermanently, isCallSttWarningHidden } from "./call-stt-warning-dialog";
import { isAndroidBrowser } from "./voice-input-platform";
import { Mic, Square } from "lucide-react";
import { getSttChoice, isCallRecordingSupported, listSttOptions, resolveCloudSttConfig, setSttChoice, startCallRecording, transcribeAudioBlob, type ActiveCallRecording } from "@/lib/stt-cloud";
import { pickPhotos, type PickedPhoto } from "@/lib/chat-image-utils";

// ── Photo Input Modal ─────────────────────────────

interface PhotoInputModalProps {
    onSend: (photos: PickedPhoto[]) => void;
    onClose: () => void;
}

export function PhotoInputModal({ onSend, onClose }: PhotoInputModalProps) {
    const [photos, setPhotos] = useState<PickedPhoto[]>([]);
    const [status, setStatus] = useState("");
    const fileInputRef = useRef<HTMLInputElement>(null);

    const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files || []);
        e.target.value = "";
        if (!files.length) return;
        setStatus("处理中…");
        try {
            const next = await pickPhotos(files);
            setPhotos(prev => [...prev, ...next].slice(0, 9));
            setStatus("");
        } catch (err) {
            setStatus(err instanceof Error ? err.message : "读取失败");
        }
    };

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div onClick={e => e.stopPropagation()} className="modal-dialog">
                <div className="ts-16 font-semibold text-center text-[var(--c-text)]">发送照片</div>
                <div className="w-full grid grid-cols-3 gap-2" style={{ maxHeight: "260px", overflowY: "auto" }}>
                    {photos.map((p, i) => (
                        <div key={i} className="relative aspect-square cursor-pointer" onClick={() => setPhotos(prev => prev.filter((_, j) => j !== i))}>
                            <img src={p.image} alt="preview" className="w-full h-full object-cover rounded-lg" />
                            <span className="absolute top-1 right-1 ts-12 text-white bg-black/50 rounded-full px-1.5">×</span>
                            {p.video && <span className="absolute bottom-1 left-1 ts-10 text-white bg-black/50 rounded-full px-1.5">实况</span>}
                        </div>
                    ))}
                    {photos.length < 9 && (
                        <button type="button" onClick={() => fileInputRef.current?.click()} className="aspect-square rounded-lg ui-placeholder-gradient ts-24 text-[var(--c-icon)]">+</button>
                    )}
                </div>
                <div className="ts-12 text-center text-[var(--c-icon)]">{status || "最多 9 张；实况图请同时选照片和视频"}</div>
                <input ref={fileInputRef} type="file" accept="image/*,video/*" multiple className="hidden" onChange={handleFileChange} />
                <div className="flex gap-3 w-full">
                    <button onClick={onClose} className="ui-btn ui-btn-ghost ui-btn-bordered-ghost flex-1">取消</button>
                    <button onClick={() => onSend(photos)} disabled={!photos.length} className="ui-btn ui-btn-success flex-1">发送</button>
                </div>
            </div>
        </div>
    );
}

// ── Red Packet Modal ─────────────────────────────

interface RedPacketModalProps {
    mode: "red_packet" | "transfer";
    isGroup?: boolean;
    onSend: (amount: number, label: string, count?: number) => void;
    onClose: () => void;
}

export function RedPacketModal({ mode, isGroup, onSend, onClose }: RedPacketModalProps) {
    const [amount, setAmount] = useState("");
    const [label, setLabel] = useState("");
    const [count, setCount] = useState("1");

    const isRedPacket = mode === "red_packet";
    const title = isRedPacket ? "发红包" : "转账";
    const defaultLabel = isRedPacket ? "恭喜发财，大吉大利" : "";
    // Brand-specific colors: WeChat red packet / transfer (CSS variables)
    const color = isRedPacket ? "var(--c-redpacket)" : "var(--c-transfer)";

    const handleSend = () => {
        const num = parseFloat(amount);
        if (!num || num <= 0) return;
        const cnt = isRedPacket ? (isGroup ? Math.max(1, parseInt(count, 10) || 1) : 1) : undefined;
        onSend(num, label.trim() || defaultLabel, cnt);
    };

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div
                onClick={e => e.stopPropagation()}
                className="w-[300px] bg-[var(--c-card)] rounded-2xl overflow-hidden"
            >
                {/* Brand-colored header -- kept as inline style */}
                <div
                    className="p-5 flex flex-col items-center gap-2"
                    style={{ background: color }}
                >
                    <div className="ts-28">{isRedPacket ? "🧧" : "💰"}</div>
                    <div className="text-white ts-16 font-semibold">{title}</div>
                </div>
                <div className="p-5 flex flex-col gap-3.5">
                    <div>
                        <div className="ts-12 text-[var(--c-icon)] mb-1.5">金额</div>
                        <div className="flex items-center gap-2">
                            <span
                                className="ts-24 font-bold"
                                style={{ color }}
                            >¥</span>
                            <input
                                value={amount}
                                onChange={e => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                                placeholder="0.00"
                                type="text"
                                inputMode="decimal"
                                className="flex-1 py-2 border-none ts-28 font-bold outline-none text-center bg-transparent"
                                style={{ borderBottom: `2px solid ${color}` }}
                                        />
                        </div>
                    </div>
                    {isRedPacket && isGroup && (
                        <div>
                            <div className="ts-12 text-[var(--c-icon)] mb-1.5">个数</div>
                            <input
                                value={count}
                                onChange={e => setCount(e.target.value.replace(/[^0-9]/g, ""))}
                                placeholder="1"
                                type="text"
                                inputMode="numeric"
                                className="ui-input w-full"
                            />
                        </div>
                    )}
                    <div>
                        <div className="ts-12 text-[var(--c-icon)] mb-1.5">
                            {isRedPacket ? "留言" : "备注"}
                        </div>
                        <input
                            value={label}
                            onChange={e => setLabel(e.target.value)}
                            placeholder={defaultLabel || "添加备注"}
                            className="ui-input w-full"
                        />
                    </div>
                    <div className="flex gap-3 mt-1">
                        <button
                            onClick={onClose}
                            className="ui-btn ui-btn-ghost ui-btn-bordered-ghost flex-1"
                        >取消</button>
                        <button
                            onClick={handleSend}
                            disabled={!parseFloat(amount)}
                            className="flex-1 py-2.5 rounded-lg border-none text-white ts-14 font-semibold"
                            style={{
                                background: parseFloat(amount) ? color : "var(--c-icon)",
                                cursor: parseFloat(amount) ? "pointer" : "default",
                            }}
                        >{isRedPacket ? "塞入红包" : "确认转账"}</button>
                    </div>
                </div>
            </div>
        </div>
    );
}

// ── Location Input Modal ─────────────────────────────

interface LocationInputModalProps {
    onSend: (locationName: string) => void;
    onClose: () => void;
}

export function LocationInputModal({ onSend, onClose }: LocationInputModalProps) {
    const [loc, setLoc] = useState("");

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div
                onClick={e => e.stopPropagation()}
                className="modal-dialog"
            >
                <div className="ts-16 font-semibold text-center text-[var(--c-text)]">分享位置</div>
                <div
                    className="w-full h-[100px] rounded-xl flex items-center justify-center relative ui-map-gradient"
                >
                    <div className="ui-map-grid" />
                    <div className="text-4xl relative z-1">📍</div>
                </div>
                <input
                    value={loc}
                    onChange={e => setLoc(e.target.value)}
                    placeholder="输入地点名称..."
                    className="ui-input w-full"
                    onKeyDown={e => { if (e.key === "Enter" && loc.trim()) onSend(loc.trim()); }}
                />
                <div className="flex gap-3 w-full">
                    <button
                        onClick={onClose}
                        className="ui-btn ui-btn-ghost ui-btn-bordered-ghost flex-1"
                    >取消</button>
                    <button
                        onClick={() => { if (loc.trim()) onSend(loc.trim()); }}
                        disabled={!loc.trim()}
                        className="ui-btn ui-btn-success flex-1"
                    >发送</button>
                </div>
            </div>
        </div>
    );
}

// ── Text Photo Modal ─────────────────────────────

interface TextPhotoModalProps {
    onSend: (text: string) => void;
    onClose: () => void;
}

export function TextPhotoModal({ onSend, onClose }: TextPhotoModalProps) {
    const [text, setText] = useState("");

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div onClick={e => e.stopPropagation()} className="modal-dialog">
                <div className="ts-16 font-semibold text-center text-[var(--c-text)]">文字图片</div>
                <div className="w-full h-[100px] rounded-xl flex items-center justify-center ui-placeholder-gradient">
                    <span className="ts-13 text-[var(--c-text)] opacity-60 px-4 text-center leading-relaxed">
                        {text.trim() || "输入文字，生成图片"}
                    </span>
                </div>
                <textarea
                    value={text}
                    onChange={e => setText(e.target.value)}
                    placeholder="描述图片内容..."
                    className="ui-input w-full"
                    rows={3}
                    style={{ resize: "none" }}
                />
                <div className="flex gap-3 w-full">
                    <button onClick={onClose} className="ui-btn ui-btn-ghost ui-btn-bordered-ghost flex-1">取消</button>
                    <button
                        onClick={() => { if (text.trim()) onSend(text.trim()); }}
                        disabled={!text.trim()}
                        className="ui-btn ui-btn-success flex-1"
                    >发送</button>
                </div>
            </div>
        </div>
    );
}

// ── System Instruction Modal ─────────────────────────────

interface SystemInstructionModalProps {
    onSend: (text: string) => void;
    onClose: () => void;
}

export function SystemInstructionModal({ onSend, onClose }: SystemInstructionModalProps) {
    const [text, setText] = useState("");
    const trimmed = text.trim();

    const submit = () => {
        if (!trimmed) return;
        onSend(trimmed);
    };

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div onClick={e => e.stopPropagation()} className="modal-dialog">
                <div className="ts-16 font-semibold text-center text-[var(--c-text)]">系统指令注入</div>
                <label className="w-full flex flex-col gap-2">
                    <span className="menu-label">指令内容</span>
                    <textarea
                        value={text}
                        onChange={e => setText(e.target.value)}
                        onKeyDown={e => {
                            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                                e.preventDefault();
                                submit();
                            }
                        }}
                        aria-label="系统指令内容"
                        className="ui-input w-full min-h-[160px]"
                        rows={6}
                        style={{ resize: "vertical" }}
                    />
                </label>
                <div className="flex gap-3 w-full">
                    <button onClick={onClose} className="ui-btn ui-btn-ghost ui-btn-bordered-ghost flex-1">取消</button>
                    <button
                        onClick={submit}
                        disabled={!trimmed}
                        className="ui-btn ui-btn-primary flex-1"
                    >注入</button>
                </div>
            </div>
        </div>
    );
}

// ── Voice Record Modal ─────────────────────────────

interface VoiceRecordModalProps {
    characterId: string;
    onSend: (text: string, audioDataUrl?: string, seconds?: number) => void;
    onClose: () => void;
}

export function VoiceRecordModal(props: VoiceRecordModalProps) {
    // 配置了语音识别接口就用“录音 → 云端识别”（安卓浏览器也能用），否则沿用原来的弹窗
    const [useCloud] = useState(() => isCallRecordingSupported() && !!resolveCloudSttConfig(props.characterId));
    return useCloud ? <CloudVoiceModal {...props} /> : <BrowserVoiceModal {...props} />;
}

type CloudPhase =
    | { kind: "idle" | "starting" | "recording" | "working" }
    | { kind: "done"; audio: string; seconds: number };

function CloudVoiceModal({ characterId, onSend, onClose }: VoiceRecordModalProps) {
    const [phase, setPhase] = useState<CloudPhase>({ kind: "idle" });
    const [text, setText] = useState("");
    const [hint, setHint] = useState("");
    const [sttId, setSttId] = useState(getSttChoice);
    const recordingRef = useRef<ActiveCallRecording | null>(null);
    const startedAtRef = useRef(0);
    const timerRef = useRef(0);
    const aliveRef = useRef(true);

    useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
            window.clearTimeout(timerRef.current);
            recordingRef.current?.cancel();
        };
    }, []);

    const recognize = async (blob: Blob) => {
        const config = resolveCloudSttConfig(characterId);
        if (!config) { setHint("没有可用的语音识别接口，请手动输入内容"); return; }
        try {
            const result = (await transcribeAudioBlob(blob, config)).trim();
            if (!aliveRef.current) return;
            // 这次没识别出来时保留原来的文字
            if (result) setText(result);
            setHint(result ? "" : "没有识别出文字，请手动输入");
        } catch (err) {
            if (aliveRef.current) setHint(`识别失败：${err instanceof Error ? err.message : String(err)}`);
        }
    };

    const stop = async () => {
        window.clearTimeout(timerRef.current);
        const current = recordingRef.current;
        recordingRef.current = null;
        if (!current) return;
        setPhase({ kind: "working" });
        try {
            const blob = await current.stop();
            if (!blob) throw new Error("没有录到声音");
            const seconds = Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000));
            const audio = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result as string);
                reader.onerror = () => reject(new Error("录音读取失败"));
                reader.readAsDataURL(blob);
            });
            await recognize(blob);
            if (aliveRef.current) setPhase({ kind: "done", audio, seconds });
        } catch (err) {
            if (!aliveRef.current) return;
            setHint(err instanceof Error ? err.message : "录音失败");
            setPhase({ kind: "idle" });
        }
    };

    const start = async () => {
        setPhase({ kind: "starting" });
        setText("");
        setHint("");
        try {
            const recording = await startCallRecording();
            if (!aliveRef.current) { recording.cancel(); return; }
            recordingRef.current = recording;
            startedAtRef.current = Date.now();
            timerRef.current = window.setTimeout(() => void stop(), 55_000);
            setPhase({ kind: "recording" });
        } catch (err) {
            if (!aliveRef.current) return;
            setHint(err instanceof Error ? err.message : "无法录音");
            setPhase({ kind: "idle" });
        }
    };

    const retry = async () => {
        if (phase.kind !== "done") return;
        const previous = phase;
        setPhase({ kind: "working" });
        await recognize(await (await fetch(previous.audio)).blob());
        if (aliveRef.current) setPhase(previous);
    };

    const busy = phase.kind === "starting" || phase.kind === "recording" || phase.kind === "working";

    return (
        <div className="modal-overlay" onClick={phase.kind === "idle" && !text ? onClose : undefined}>
            <div onClick={e => e.stopPropagation()} className="modal-dialog relative">
                <div className="ts-16 font-semibold text-center text-[var(--c-text)]">语音消息</div>
                <div className="w-full flex flex-col items-center gap-3 py-4">
                    {(phase.kind === "idle" || phase.kind === "starting") && (
                        <button type="button" onClick={() => void start()} disabled={busy} aria-label="开始录音" className="w-[64px] h-[64px] rounded-full bg-[var(--c-success)] flex items-center justify-center">
                            <Mic size={28} color="white" />
                        </button>
                    )}
                    {phase.kind === "recording" && (
                        <button type="button" onClick={() => void stop()} aria-label="停止录音" className="w-[64px] h-[64px] rounded-full bg-[var(--c-danger)] flex items-center justify-center" style={{ animation: "voicecall-pulse 1.5s ease-in-out infinite" }}>
                            <Square size={22} color="white" fill="white" />
                        </button>
                    )}
                    {phase.kind !== "done" && (
                        <span className="ts-13 text-[var(--c-icon)]">{phase.kind === "recording" ? "正在录音，点击停止" : phase.kind === "working" ? "识别中..." : "点击开始说话，也可以直接打字"}</span>
                    )}
                    {hint && <p className="ts-12 text-[var(--c-icon)] text-center">{hint}</p>}
                    {(phase.kind === "idle" || phase.kind === "done") && (
                        <textarea className="voice-text-mode-input" rows={3} value={text} placeholder="语音条内容..." aria-label="语音条内容" onChange={e => setText(e.target.value)} />
                    )}
                    {phase.kind === "done" && (
                        <>
                            <audio controls src={phase.audio} style={{ width: "100%" }} />
                            <div className="flex gap-2 w-full">
                                <select className="ui-input flex-1 min-w-0 ts-12" aria-label="语音识别接口" value={sttId} onChange={e => { setSttId(e.target.value); setSttChoice(e.target.value); }}>
                                    <option value="">自动选择接口</option>
                                    {listSttOptions().map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                                </select>
                                <button type="button" className="ui-btn ui-btn-ghost ui-btn-bordered-ghost" onClick={() => void retry()}>重新识别</button>
                            </div>
                            <button type="button" className="ui-btn ui-btn-ghost" onClick={() => void start()}>重录</button>
                        </>
                    )}
                </div>
                <div className="flex gap-3 w-full">
                    <button type="button" onClick={onClose} className="ui-btn ui-btn-ghost ui-btn-bordered-ghost flex-1">取消</button>
                    <button
                        type="button"
                        className="ui-btn ui-btn-success flex-1"
                        disabled={busy || !text.trim()}
                        onClick={() => phase.kind === "done" ? onSend(text.trim(), phase.audio, phase.seconds) : onSend(text.trim())}
                    >发送</button>
                </div>
            </div>
        </div>
    );
}

function BrowserVoiceModal({ characterId, onSend, onClose }: VoiceRecordModalProps) {
    const androidTextInputOnlyRef = useRef(isAndroidBrowser());
    const androidTextInputOnly = androidTextInputOnlyRef.current;
    const [state, setState] = useState<"idle" | "recording" | "processing" | "done">("idle");
    const [inputMode, setInputMode] = useState<"voice" | "text">(() => androidTextInputOnly ? "text" : "voice");
    const [interim, setInterim] = useState("");
    const [finalText, setFinalText] = useState("");
    const [manualText, setManualText] = useState("");
    const [audioDataUrl, setAudioDataUrl] = useState<string | null>(null);
    const [showSttWarning, setShowSttWarning] = useState(false);
    const sttRef = useRef<{ stop: () => void; abort: () => void } | null>(null);
    const recorderRef = useRef<MediaRecorder | null>(null);
    const chunksRef = useRef<Blob[]>([]);
    const streamRef = useRef<MediaStream | null>(null);
    const gotFinalRef = useRef(false);

    const showSttCompatibilityWarning = useCallback(() => {
        if (androidTextInputOnly) {
            setInputMode("text");
            return;
        }
        if (isCallSttWarningHidden()) {
            setInputMode("text");
            return;
        }
        setShowSttWarning(true);
    }, [androidTextInputOnly]);

    const handleNeverShowSttWarning = useCallback(() => {
        hideCallSttWarningPermanently();
        setShowSttWarning(false);
        setInputMode("text");
    }, []);

    const startRecording = useCallback(async () => {
        if (androidTextInputOnly) {
            setInputMode("text");
            return;
        }
        setState("idle");
        setInterim("");
        setFinalText("");
        setAudioDataUrl(null);
        chunksRef.current = [];
        gotFinalRef.current = false;

        // Start STT (browser Web Speech API) before opening the mic. Unsupported
        // Android browsers should show the fallback prompt without flashing recording UI.
        const { createSTTSession } = await import("@/lib/stt-service");
        const stt = createSTTSession({
            onInterim: (t) => setInterim(t),
            onFinal: (t) => { gotFinalRef.current = true; setFinalText(t); setState("done"); recorderRef.current?.stop(); },
            onError: (e) => { setInterim(e); setState("idle"); recorderRef.current?.stop(); showSttCompatibilityWarning(); },
            onEnd: () => { if (!gotFinalRef.current) { setState("idle"); recorderRef.current?.stop(); } },
            onNoSpeech: () => { setInterim("未检测到语音"); setState("idle"); recorderRef.current?.stop(); showSttCompatibilityWarning(); },
        }, "zh-CN");

        if (!stt.isSupported) {
            showSttCompatibilityWarning();
            return;
        }

        if (!navigator.mediaDevices?.getUserMedia) {
            setInterim("无法访问麦克风");
            showSttCompatibilityWarning();
            return;
        }

        let stream: MediaStream | null = null;
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch {
            setInterim("无法访问麦克风");
            showSttCompatibilityWarning();
            return;
        }
        streamRef.current = stream;

        // Start recorder
        const recorder = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm" });
        recorderRef.current = recorder;
        recorder.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
        recorder.onstop = () => {
            stream!.getTracks().forEach(t => t.stop());
            if (chunksRef.current.length > 0) {
                const blob = new Blob(chunksRef.current, { type: "audio/webm" });
                const reader = new FileReader();
                reader.onload = () => setAudioDataUrl(reader.result as string);
                reader.readAsDataURL(blob);
            }
        };
        recorder.start();

        sttRef.current = stt;
        setState("recording");
        setInterim("🎙️ 正在听...");
        stt.start();
    }, [androidTextInputOnly, characterId, showSttCompatibilityWarning]);

    const stopRecording = () => {
        sttRef.current?.stop();
        recorderRef.current?.stop();
        setState("processing");
        setInterim("识别中...");
    };

    useEffect(() => () => { sttRef.current?.abort(); recorderRef.current?.stop(); streamRef.current?.getTracks().forEach(t => t.stop()); }, []);

    const switchInputMode = () => {
        if (androidTextInputOnly) {
            setInputMode("text");
            return;
        }
        if (inputMode === "voice") {
            sttRef.current?.abort();
            if (recorderRef.current && recorderRef.current.state !== "inactive") {
                recorderRef.current.stop();
            }
            streamRef.current?.getTracks().forEach(t => t.stop());
            setState("idle");
            setInterim("");
            setInputMode("text");
        } else {
            setInputMode("voice");
        }
    };

    const canSend = inputMode === "text" ? !!manualText.trim() : state === "done" && !!finalText.trim();

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div onClick={e => e.stopPropagation()} className="modal-dialog relative">
                {!androidTextInputOnly && (
                    <button
                        type="button"
                        className="voice-input-mode-toggle"
                        onClick={switchInputMode}
                        aria-label={inputMode === "voice" ? "切换到文字输入" : "切换到语音输入"}
                        title={inputMode === "voice" ? "文字输入" : "语音输入"}
                    >
                        {inputMode === "voice" ? "Aa" : (
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                                <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                                <line x1="12" y1="19" x2="12" y2="22" />
                            </svg>
                        )}
                    </button>
                )}
                <div className="ts-16 font-semibold text-center text-[var(--c-text)]">语音消息</div>
                <div className="w-full min-h-[80px] flex flex-col items-center justify-center gap-3 py-4">
                    {inputMode === "text" ? (
                        <textarea
                            value={manualText}
                            onChange={e => setManualText(e.target.value)}
                            className="voice-text-mode-input"
                            placeholder="输入语音条内容..."
                            rows={3}
                        />
                    ) : state === "idle" && (
                        <button onClick={startRecording} className="w-[64px] h-[64px] rounded-full bg-[var(--c-success)] flex items-center justify-center">
                            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                            </svg>
                        </button>
                    )}
                    {state === "recording" && (
                        <button onClick={stopRecording} className="w-[64px] h-[64px] rounded-full bg-[var(--c-danger)] flex items-center justify-center" style={{ animation: "voicecall-pulse 1.5s ease-in-out infinite" }}>
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="white"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
                        </button>
                    )}
                    {state === "processing" && (
                        <div className="w-[64px] h-[64px] rounded-full bg-[var(--c-input)] flex items-center justify-center">
                            <svg width="24" height="24" viewBox="0 0 24 24" className="animate-spin" fill="none" stroke="var(--c-icon)" strokeWidth="2"><path d="M12 2a10 10 0 0 1 10 10" strokeLinecap="round" /></svg>
                        </div>
                    )}
                    {state === "done" && (
                        <>
                            <div className="ts-14 text-[var(--c-text)] text-center px-4 leading-relaxed">{finalText}</div>
                            {audioDataUrl && <audio controls src={audioDataUrl} style={{ width: "100%" }} />}
                            <button type="button" className="ui-btn ui-btn-ghost" onClick={startRecording}>重录</button>
                        </>
                    )}
                    {(state === "recording" || state === "processing") && (
                        <span className="ts-13 text-[var(--c-icon)]">{interim || "点击停止录音"}</span>
                    )}
                </div>
                <div className="flex gap-3 w-full">
                    <button onClick={onClose} className="ui-btn ui-btn-ghost ui-btn-bordered-ghost flex-1">取消</button>
                    <button
                        onClick={() => {
                            if (!canSend) return;
                            if (inputMode === "text") onSend(manualText.trim());
                            else onSend(finalText.trim(), audioDataUrl || undefined);
                        }}
                        disabled={!canSend}
                        className="ui-btn ui-btn-success flex-1"
                    >发送</button>
                </div>
                {!androidTextInputOnly && showSttWarning && (
                    <CallSttWarningDialog
                        title="语音消息提示"
                        message="当前浏览器可能不支持语音识别、系统麦克风权限未开启，或麦克风没有输入。你可以点击右上角 Aa，改用文字输入来发送语音条内容。"
                        onClose={() => setShowSttWarning(false)}
                        onNeverShow={handleNeverShowSttWarning}
                    />
                )}
            </div>
        </div>
    );
}
