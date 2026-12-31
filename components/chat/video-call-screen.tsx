"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { useCallErrorDelete } from "./use-call-error-delete";
import { ChatSession, ChatMessage, loadChatMessages, pushChatMessage, getLatestCharacterStateValues } from "@/lib/chat-storage";
import { getStatusRegionConfig, isCustomStatusRegionActive } from "@/lib/chat-status-region";
import type { StateValue } from "@/lib/chat-storage";
import { parseStateValues, mergeStateValues } from "@/lib/state-value-parser";
import { parseAIResponse } from "@/lib/rich-message-parser";
import { generateChatCompletion, flattenCompletionResult } from "@/lib/chat-engine";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { cancelFollowUp } from "@/lib/follow-up-service";
import { createSTTSession, type STTSession } from "@/lib/stt-service";
import { resolveVoiceConfig, synthesizeSpeech, playAudioBlob, playAudioBlobViaMediaElement, setCallAudioSessionActive } from "@/lib/tts-service";
import { isCallRecordingSupported, resolveCloudSttConfig } from "@/lib/stt-cloud";
import { useHoldToTalk } from "./use-hold-to-talk";
import { saveCallAudio } from "@/lib/call-record";
import { TranscriptEditor } from "./transcript-editor";
import { CallMiniWindow } from "./call-mini-window";
import { CallAmbience } from "./call-ambience";
import { CallSprite } from "./call-sprite";
import { suspendKeepAliveForCall, resumeKeepAliveAfterCall } from "@/lib/use-weixin-bridge";
import { BilingualTextBlock } from "./message-bubble";
import { splitBilingualText } from "@/lib/bilingual-text";
import { NarrationToggle } from "./narration-toggle";
import { CallTools } from "./call-tools";
import { splitNarration } from "@/lib/call-narration";
import type { Character } from "@/lib/character-types";
import { useCallKeyboardOffsetStyle } from "./use-call-keyboard-offset";
import { CallSttWarningDialog, hideCallSttWarningPermanently, isCallSttWarningHidden } from "./call-stt-warning-dialog";
import { isAndroidBrowser, isIOSDevice } from "./voice-input-platform";
import { CallVolumeControl } from "./call-volume-control";
import { startIncomingCallVibration } from "@/lib/call-vibration";

// ── Types ───────────────────────────────────────────

type CallState =
    | "CONNECTING"
    | "IDLE"
    | "USER_SPEAKING"
    | "PROCESSING"
    | "AI_SPEAKING"
    | "ENDED";

type SubtitleEntry = {
    id: string;
    role: "user" | "assistant" | "narration";
    text: string;
};

type VideoCallScreenProps = {
    session: ChatSession;
    character: Character;
    onEnd: () => void;
    onConnect?: () => void;
    initiator?: "user" | "character";
    /** 通话是否处于缩小的悬浮窗状态：暂停麦克风监听/计时/语音播放，仅显示背景+名字 */
    minimized?: boolean;
    /** 点击左上角返回键：请求缩小为悬浮窗（通话逻辑冻结，不挂断） */
    onMinimize?: () => void;
    /** 点击悬浮窗：请求恢复为全屏通话界面 */
    onRestore?: () => void;
};

function stripBilingualForSpeech(text: string): string {
    return text
        .split("\n")
        .map(line => splitBilingualText(line)?.original || line)
        .join("\n");
}

// ── Component ───────────────────────────────────────

export function VideoCallScreen({ session, character, onEnd, onConnect, initiator = "user", minimized = false, onMinimize, onRestore }: VideoCallScreenProps) {
    // 同 voice-call-screen：iOS 保留 Web Speech 免提 + Web Audio 播放；
    // 其余设备改按住说话 + 云端转写，播放走媒体元素。没配识别时回落旧行为。
    const iosDeviceRef = useRef(isIOSDevice());
    const iosDevice = iosDeviceRef.current;
    const holdToTalkRef = useRef(
        !iosDeviceRef.current && isCallRecordingSupported() && resolveCloudSttConfig(session.contactId) !== null,
    );
    const holdToTalk = holdToTalkRef.current;
    const androidTextInputOnlyRef = useRef(isAndroidBrowser() && !holdToTalkRef.current);
    const androidTextInputOnly = androidTextInputOnlyRef.current;
    const playCallAudio = iosDevice ? playAudioBlob : playAudioBlobViaMediaElement;
    const keyboardOffsetStyle = useCallKeyboardOffsetStyle();
    const [callState, setCallState] = useState<CallState>("CONNECTING");
    const hasConnectedRef = useRef(false);
    const [callDuration, setCallDuration] = useState(0);
    const [toolsOpen, setToolsOpen] = useState(false);
    const [spriteSlot, setSpriteSlot] = useState<HTMLDivElement | null>(null);
    const [subtitles, setSubtitles] = useState<SubtitleEntry[]>([]);
    const errorPress = useCallErrorDelete(id => setSubtitles(prev => prev.filter(entry => entry.id !== id)));
    const [pending, setPending] = useState(0); // 还没让对方回复的条数
    const [interimText, setInterimText] = useState("");
    const [isMuted, setIsMuted] = useState(false);
    const [isSpeakerMuted, setIsSpeakerMuted] = useState(false);
    const [inputMode, setInputMode] = useState<"voice" | "text">(() => androidTextInputOnly ? "text" : "voice");
    const [typedText, setTypedText] = useState("");
    const [bgImageResolved, setBgImageResolved] = useState<string | null>(null);
    const [cameraEnabled, setCameraEnabled] = useState(false);
    const [cameraFacingMode, setCameraFacingMode] = useState<"user" | "environment">("user");
    const [cameraError, setCameraError] = useState<string | null>(null);
    const [pipSwapped, setPipSwapped] = useState(false);
    const [showSttWarning, setShowSttWarning] = useState(false);

    const sttRef = useRef<STTSession | null>(null);
    const audioAbortRef = useRef<(() => void) | null>(null);
    const timerRef = useRef<NodeJS.Timeout | null>(null);
    const subtitlesScrollRef = useRef<HTMLDivElement | null>(null);
    const callStartRef = useRef<number>(0);
    const pausedAtRef = useRef<number | null>(null);
    const minimizedRef = useRef(false);
    const stateRef = useRef<string>("CONNECTING");
    const interimTextRef = useRef<string>("");
    const sttWarningShownRef = useRef(false);
    const messagesRef = useRef<ChatMessage[]>([]);
    const cameraStreamRef = useRef<MediaStream | null>(null);
    const cameraEnabledRef = useRef<boolean>(false);
    const videoElRef = useRef<HTMLVideoElement | null>(null);
    const isSpeakerMutedRef = useRef<boolean>(false);
    const _initUi = resolveUserIdentity(session.contactId, "chat");
    const userNameRef = useRef<string>(_initUi?.name || "你");
    const userAvatarRef = useRef<string | null>(_initUi?.avatarUrl || null);

    useEffect(() => { stateRef.current = callState; }, [callState]);
    useEffect(() => { minimizedRef.current = minimized; }, [minimized]);

    // 缩小为悬浮窗：冻结通话——停止监听、打断在播放的语音（摄像头继续保留，方便恢复时不用重新申请权限）
    useEffect(() => {
        if (!minimized) return;
        if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
        setInterimText("");
        if (audioAbortRef.current) { audioAbortRef.current(); audioAbortRef.current = null; }
        if (window.speechSynthesis) window.speechSynthesis.cancel();
    }, [minimized]);

    // 来电等待接听：循环振动（开关在聊天主页，iOS 网页不支持自动无效果）
    useEffect(() => {
        if (initiator !== "character" || callState !== "CONNECTING") return;
        const stop = startIncomingCallVibration();
        return stop;
    }, [initiator, callState]);

    // Pause WeChat keep-alive while the call holds the mic/audio; restore on exit.
    useEffect(() => {
        suspendKeepAliveForCall();
        return () => { resumeKeepAliveAfterCall(); };
    }, []);
    useEffect(() => { interimTextRef.current = interimText; }, [interimText]);
    useEffect(() => { cameraEnabledRef.current = cameraEnabled; }, [cameraEnabled]);

    const showSttCompatibilityWarning = useCallback(() => {
        if (androidTextInputOnly) {
            setInputMode("text");
            return;
        }
        if (sttWarningShownRef.current || isCallSttWarningHidden()) return;
        sttWarningShownRef.current = true;
        setShowSttWarning(true);
    }, [androidTextInputOnly]);

    const handleNeverShowSttWarning = useCallback(() => {
        hideCallSttWarningPermanently();
        setShowSttWarning(false);
    }, []);

    useEffect(() => {
        const el = subtitlesScrollRef.current;
        if (!el) return;
        const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
        if (distanceFromBottom < 60) {
            window.requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; });
        }
    }, [subtitles.length, interimText]);
    useEffect(() => {
        isSpeakerMutedRef.current = isSpeakerMuted;
        if (isSpeakerMuted && audioAbortRef.current) {
            audioAbortRef.current();
            audioAbortRef.current = null;
        }
    }, [isSpeakerMuted]);

    useEffect(() => {
        if (!cameraError) return;
        const timer = window.setTimeout(() => setCameraError(null), 3500);
        return () => window.clearTimeout(timer);
    }, [cameraError]);

    const stopCameraStream = useCallback(() => {
        const stream = cameraStreamRef.current;
        if (stream) {
            stream.getTracks().forEach((track) => track.stop());
            cameraStreamRef.current = null;
        }
        if (videoElRef.current) {
            videoElRef.current.srcObject = null;
        }
    }, []);

    const startCameraStream = useCallback(async (facingMode: "user" | "environment") => {
        if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
            setCameraError("当前环境不支持摄像头");
            return false;
        }
        // 安卓必须先释放旧流：摄像头被旧 track 占用时，请求另一颗摄像头会失败，
        // 或在 ideal 模式下被静默降级回前置（看起来"切不动"）。
        stopCameraStream();
        try {
            let stream: MediaStream;
            try {
                // exact 优先：切换语义明确，拿不到目标摄像头时真正报错而非静默回退
                stream = await navigator.mediaDevices.getUserMedia({
                    video: { facingMode: { exact: facingMode }, width: { ideal: 640 }, height: { ideal: 480 } },
                    audio: false,
                });
            } catch {
                stream = await navigator.mediaDevices.getUserMedia({
                    video: { facingMode: { ideal: facingMode }, width: { ideal: 640 }, height: { ideal: 480 } },
                    audio: false,
                });
            }
            cameraStreamRef.current = stream;
            if (videoElRef.current) {
                videoElRef.current.srcObject = stream;
                videoElRef.current.play().catch(() => {});
            }
            return true;
        } catch (err) {
            console.warn("[VideoCall] getUserMedia failed:", err);
            setCameraError("无法访问摄像头");
            return false;
        }
    }, [stopCameraStream]);

    const handleCameraToggle = useCallback(async () => {
        if (cameraEnabled) {
            stopCameraStream();
            setCameraEnabled(false);
            return;
        }
        const ok = await startCameraStream(cameraFacingMode);
        if (ok) setCameraEnabled(true);
    }, [cameraEnabled, cameraFacingMode, startCameraStream, stopCameraStream]);

    const handleSwitchFacing = useCallback(async () => {
        if (!cameraEnabled) {
            setCameraError("请先打开摄像头");
            return;
        }
        const next: "user" | "environment" = cameraFacingMode === "user" ? "environment" : "user";
        const ok = await startCameraStream(next);
        if (ok) setCameraFacingMode(next);
        else {
            setCameraError("无法切换摄像头");
            await startCameraStream(cameraFacingMode);
        }
    }, [cameraEnabled, cameraFacingMode, startCameraStream]);

    // 代替摄像头画面的固定图片（摄像头关闭时发给角色）
    const [cameraImage, setCameraImage] = useState(() => typeof window === "undefined" ? "" : localStorage.getItem("call-camera-image") || "");
    const pickCameraImage = async (file?: File) => {
        if (!file) return;
        try {
            const bitmap = await createImageBitmap(file);
            const scale = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height));
            const canvas = document.createElement("canvas");
            canvas.width = Math.round(bitmap.width * scale);
            canvas.height = Math.round(bitmap.height * scale);
            canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            const url = canvas.toDataURL("image/jpeg", 0.7);
            localStorage.setItem("call-camera-image", url);
            setCameraImage(url);
        } catch {
            alert("这张图片无法读取或保存，请换一张");
        }
    };

    // 连续抽帧：两次发言之间按频率存画面，发送时拼成一张带序号的图
    const [frameEvery, setFrameEvery] = useState(() => typeof window === "undefined" ? 0 : Number(localStorage.getItem("call-frame-every")) || 0);
    const framesRef = useRef<HTMLCanvasElement[]>([]);
    useEffect(() => {
        framesRef.current = [];
        if (!frameEvery) return;
        const timer = window.setInterval(() => {
            const video = videoElRef.current;
            if (!cameraEnabledRef.current) { framesRef.current = []; return; }
            if (!video?.videoWidth) return;
            const frame = document.createElement("canvas");
            frame.width = 320;
            frame.height = Math.round(video.videoHeight / video.videoWidth * 320);
            frame.getContext("2d")?.drawImage(video, 0, 0, frame.width, frame.height);
            framesRef.current = [...framesRef.current, frame].slice(-9); // 只留最近 9 帧
        }, frameEvery * 1000);
        return () => window.clearInterval(timer);
    }, [frameEvery]);

    const captureCameraFrame = useCallback((): string | null => {
        const video = videoElRef.current;
        if (!cameraEnabledRef.current) return localStorage.getItem("call-camera-image");
        if (!video || !video.videoWidth || !video.videoHeight) return null;
        try {
            const frames = framesRef.current;
            framesRef.current = [];
            if (frames.length > 1) {
                const { width: w, height: h } = frames[0];
                const sheet = document.createElement("canvas");
                sheet.width = w * 3;
                sheet.height = h * Math.ceil(frames.length / 3) + 28;
                const g = sheet.getContext("2d");
                if (g) {
                    g.fillStyle = "#000";
                    g.fillRect(0, 0, sheet.width, sheet.height);
                    g.font = "20px sans-serif";
                    g.fillStyle = "#fff";
                    g.fillText("同一摄像头的连续画面，按序号从早到晚", 8, 21);
                    frames.forEach((frame, i) => {
                        const x = (i % 3) * w, y = Math.floor(i / 3) * h + 28;
                        g.drawImage(frame, x, y, w, h);
                        g.fillStyle = "#fff";
                        g.fillText(String(i + 1), x + 8, y + 24);
                    });
                    return sheet.toDataURL("image/jpeg", 0.7);
                }
            }
            const canvas = document.createElement("canvas");
            const targetWidth = 640;
            const targetHeight = Math.round((video.videoHeight / video.videoWidth) * targetWidth);
            canvas.width = targetWidth;
            canvas.height = targetHeight;
            const ctx = canvas.getContext("2d");
            if (!ctx) return null;
            ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
            return canvas.toDataURL("image/jpeg", 0.7);
        } catch (err) {
            console.warn("[VideoCall] frame capture failed:", err);
            return null;
        }
    }, []);

    // ── Resolve videoBackground from IndexedDB ──────

    useEffect(() => {
        if (!session.videoBackground) {
            setBgImageResolved(null);
            return;
        }
        if (session.videoBackground.startsWith("data:") || session.videoBackground.startsWith("http")) {
            setBgImageResolved(session.videoBackground);
            return;
        }
        import("@/lib/chat-asset-storage").then(({ getChatImageFromIndexedDB }) => {
            getChatImageFromIndexedDB(session.videoBackground!).then(dataUrl => {
                if (dataUrl) setBgImageResolved(dataUrl);
            });
        });
    }, [session.videoBackground]);

    // ── Call timer ───────────────────────────────────

    useEffect(() => {
        if (callState === "CONNECTING" || callState === "ENDED") return;
        if (!callStartRef.current) callStartRef.current = Date.now();

        // 缩小为悬浮窗：冻结计时显示，不再推进
        if (minimized) {
            if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
            if (pausedAtRef.current === null) pausedAtRef.current = Date.now();
            return;
        }
        // 从悬浮窗恢复：把冻结期间流逝的时间补回起点，避免时长跳变
        if (pausedAtRef.current !== null) {
            callStartRef.current += Date.now() - pausedAtRef.current;
            pausedAtRef.current = null;
        }

        timerRef.current = setInterval(() => {
            setCallDuration(Math.floor((Date.now() - callStartRef.current) / 1000));
        }, 1000);

        return () => { if (timerRef.current) clearInterval(timerRef.current); };
    }, [callState, minimized]);

    // ── Connecting animation ─────────────────────────

    useEffect(() => {
        cancelFollowUp(session.id);

        const ui = resolveUserIdentity(session.contactId, "chat");
        userNameRef.current = ui?.name || "你";
        userAvatarRef.current = ui?.avatarUrl || null;

        messagesRef.current = loadChatMessages(session.id);

        const lastMsg = messagesRef.current[messagesRef.current.length - 1];
        const initRole = initiator === "character" ? "assistant" : "user";
        if (!lastMsg || !(lastMsg.content.includes("发起了视频通话"))) {
            const callMsg = initiator === "character"
                ? `[我向${userNameRef.current}发起了视频通话]`
                : `[我向${character.name}发起了视频通话]`;
            const sysMsg = pushChatMessage({
                sessionId: session.id,
                role: initRole,
                content: callMsg,
            });
            messagesRef.current = [...messagesRef.current, sysMsg];
        }

        // User-initiated: auto-connect after 3s fake dial
        // Character-initiated: wait for user to accept
        let connectTimer: NodeJS.Timeout | undefined;
        if (initiator !== "character") {
            connectTimer = setTimeout(() => setCallState("IDLE"), 3000);
        }

        return () => {
            if (connectTimer) clearTimeout(connectTimer);
            if (timerRef.current) clearInterval(timerRef.current);
            stopCameraStream();
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Track first connect
    useEffect(() => {
        if (callState !== "CONNECTING" && !hasConnectedRef.current) {
            hasConnectedRef.current = true;
        }
    }, [callState]);

    const formatTime = (seconds: number) => {
        const m = Math.floor(seconds / 60);
        const s = seconds % 60;
        return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
    };

    const stateLabel = (): string => {
        switch (callState) {
            case "CONNECTING": return initiator === "character" ? "来电..." : "正在呼叫...";
            case "IDLE": return isMuted ? "已静音" : "视频通话中";
            case "USER_SPEAKING": return "正在聆听...";
            case "PROCESSING": return "对方正在思考...";
            case "AI_SPEAKING": return "对方正在说话...";
            case "ENDED": return "通话已结束";
        }
    };

    // ── AI response processing ──

    const processAIResponse = useCallback((aiResponseText: string): { cleanParts: string[]; stateValues: StateValue[] } => {
        const previousState = getLatestCharacterStateValues(session.contactId);

        const { parts, stateValues, freshStateValues, statusPanel, innerMonologue } = parseAIResponse(aiResponseText, previousState);

        // 自定义状态栏渲染戳：不盖的话 custom 模式下 [状态栏] 原文按 markdown 渲染，看着像掉格式
        const statusRegionMode = statusPanel && isCustomStatusRegionActive(getStatusRegionConfig(session.id))
            ? ("custom" as const)
            : undefined;

        // Filter out non-chat action types
        const chatParts = parts.filter(p =>
            !p.mediaType || !["voice_call", "video_call", "poke", "accept_red_packet", "decline_red_packet", "accept_transfer", "decline_transfer", "accept_payment_request", "decline_payment_request"].includes(p.mediaType)
        );

        if (chatParts.length === 0 && (statusPanel || innerMonologue)) {
            const aiMsg = pushChatMessage({
                sessionId: session.id, role: "assistant", content: "",
                statusPanel,
                statusRegionMode,
                innerMonologue, stateValues: stateValues.length > 0 ? stateValues : undefined,
                freshStateValues,
            });
            messagesRef.current = [...messagesRef.current, aiMsg];
        } else {
            const newMsgs = chatParts.map((part, idx) =>
                pushChatMessage({
                    sessionId: session.id, role: "assistant", content: part.content,
                    mediaType: part.mediaType,
                    mediaData: part.mediaData, mediaUrl: part.mediaUrl,
                    statusPanel: idx === 0 && statusPanel ? statusPanel : undefined,
                    statusRegionMode: idx === 0 && statusPanel ? statusRegionMode : undefined,
                    innerMonologue: idx === 0 && innerMonologue ? innerMonologue : undefined,
                    stateValues: idx === 0 && stateValues.length > 0 ? stateValues : undefined,
                    freshStateValues: idx === 0 ? freshStateValues : undefined,
                })
            );
            messagesRef.current = [...messagesRef.current, ...newMsgs];
        }

        const cleanParts = chatParts
            .filter(p => !p.mediaType && p.content.trim())
            .map(p => p.content);

        return { cleanParts, stateValues };
    }, [session.id, session.contactId]);

    // 可以连着发多条；点「让对方回复」后角色才一起回
    const say = useCallback((text: string, audio?: Blob) => {
        const userMsg = pushChatMessage({ sessionId: session.id, role: "user", content: text });
        messagesRef.current = [...messagesRef.current, userMsg];
        if (audio) void saveCallAudio(userMsg.id, audio);
        setSubtitles(prev => [...prev, { id: userMsg.id, role: "user", text }]);
        setPending(n => n + 1);
        setInterimText("");
        setCallState("IDLE");
    }, [session.id]);

    // ── Full conversation turn ──────────────────────

    const runConversationTurn = useCallback(async () => {
        setPending(0);
        setCallState("PROCESSING");
        setInterimText("");

        try {
            const frame = captureCameraFrame();
            const aiResponseText = flattenCompletionResult(await generateChatCompletion(session, messagesRef.current, {
                appTags: ["chat", "video"],
                attachedImages: frame ? [frame] : undefined,
            }));
            if (stateRef.current === "ENDED") return;

            const { cleanParts } = processAIResponse(aiResponseText);
            const voiceConfig = resolveVoiceConfig(session.contactId);
            const lines = cleanParts.flatMap(splitNarration);
            for (let i = 0; i < lines.length; i++) {
                if (stateRef.current === "ENDED") return;
                setSubtitles(prev => [...prev, { id: `ai-${Date.now()}-${i}`, role: lines[i].narration ? "narration" : "assistant", text: lines[i].text }]);

                // 缩小为悬浮窗期间收到的回复：只静默记录文字，不播放语音
                if (minimizedRef.current) continue;

                setCallState("AI_SPEAKING");
                if (!lines[i].narration && voiceConfig && !isSpeakerMutedRef.current) {
                    try {
                        const audioBlob = await synthesizeSpeech(stripBilingualForSpeech(lines[i].text), voiceConfig);
                        if (audioBlob) void saveCallAudio([...messagesRef.current].reverse().find(m => m.role === "assistant" && m.content.includes(lines[i].text))?.id, audioBlob);
                        if ((stateRef.current as CallState) === "ENDED") return;
                        if (audioBlob && !minimizedRef.current && !isSpeakerMutedRef.current) {
                            const { promise, abort } = playCallAudio(audioBlob);
                            audioAbortRef.current = abort;
                            await promise;
                            audioAbortRef.current = null;
                        }
                    } catch (e) { console.warn("[VideoCall] TTS failed:", e); }
                } else if (i < lines.length - 1) {
                    await new Promise(done => setTimeout(done, 900));
                }
            }

            if (stateRef.current !== "ENDED") setCallState("IDLE");
        } catch (error: any) {
            if (stateRef.current !== "ENDED") {
                setPending(1);
                setSubtitles(prev => [...prev, { id: `err-${Date.now()}`, role: "assistant", text: `⚠️ ${error?.message || "发送失败"}` }]);
                setCallState("IDLE");
            }
        }
    }, [session, processAIResponse, captureCameraFrame, playCallAudio]);

    // ── Auto-listen ────────────────────────────────

    const startListening = useCallback(() => {
        if (holdToTalk) return; // 按住说话模式不用 Web Speech 自动监听
        if (androidTextInputOnly) {
            setInputMode("text");
            return;
        }
        if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
        setInterimText(""); interimTextRef.current = "";

        const stt = createSTTSession({
            onInterim: (text) => {
                setInterimText(text); interimTextRef.current = text;
                if (stateRef.current === "IDLE") setCallState("USER_SPEAKING");
            },
            onFinal: (text) => {
                sttRef.current = null;
                if (text.trim()) say(text.trim());
                else { setInterimText(""); setCallState("IDLE"); }
            },
            onError: () => {
                sttRef.current = null; setInterimText("");
                showSttCompatibilityWarning();
                if (stateRef.current === "USER_SPEAKING" || stateRef.current === "IDLE") setCallState("IDLE");
            },
            onNoSpeech: () => {
                sttRef.current = null;
                showSttCompatibilityWarning();
                if (stateRef.current === "IDLE" || stateRef.current === "USER_SPEAKING") {
                    setTimeout(() => { if (stateRef.current === "IDLE") startListening(); }, 300);
                }
            },
            onEnd: () => {
                sttRef.current = null;
                if (stateRef.current === "USER_SPEAKING" || stateRef.current === "IDLE") {
                    const fallback = interimTextRef.current;
                    if (fallback.trim()) say(fallback.trim());
                    else { setInterimText(""); setCallState("IDLE"); }
                }
            },
        }, "zh-CN");

        sttRef.current = stt;
        if (stt.isSupported) stt.start();
        else {
            sttRef.current = null;
            showSttCompatibilityWarning();
        }
    }, [androidTextInputOnly, holdToTalk, say, session.contactId, showSttCompatibilityWarning]);

    useEffect(() => {
        if (holdToTalk) return; // 按住说话模式无自动监听
        if (inputMode === "text" && sttRef.current) {
            sttRef.current.abort();
            sttRef.current = null;
            setInterimText("");
        }
        if (!androidTextInputOnly && inputMode === "voice" && callState === "IDLE" && !isMuted && !minimized) {
            const timer = setTimeout(() => { if (stateRef.current === "IDLE" && !minimizedRef.current) startListening(); }, 500);
            return () => clearTimeout(timer);
        }
        if (isMuted && sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
    }, [androidTextInputOnly, holdToTalk, callState, isMuted, inputMode, minimized, pending, startListening]);

    const handleInputModeToggle = useCallback(() => {
        if (androidTextInputOnly) {
            if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
            setInterimText("");
            if (stateRef.current === "USER_SPEAKING") setCallState("IDLE");
            setInputMode("text");
            return;
        }
        if (inputMode === "voice") {
            if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
            setInterimText("");
            if (stateRef.current === "USER_SPEAKING") setCallState("IDLE");
            setInputMode("text");
        } else {
            setInputMode("voice");
        }
    }, [androidTextInputOnly, inputMode]);

    const handleTextSubmit = useCallback(() => {
        const text = typedText.trim();
        if (!text || callState !== "IDLE") return;
        if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
        setTypedText("");
        say(text);
    }, [typedText, callState, say]);

    // 按住说话（非 iOS）：按下录音，松开转写后走对话轮
    const holdInput = useHoldToTalk({
        characterId: session.contactId,
        canStart: () => stateRef.current === "IDLE",
        enabled: () => inputMode === "voice",
        onRecordingStart: () => {
            setInterimText("");
            if (stateRef.current === "IDLE") setCallState("USER_SPEAKING");
        },
        onTranscribeStart: () => {
            if (stateRef.current === "USER_SPEAKING") setCallState("PROCESSING");
        },
        onTranscript: (text, audio) => { void say(text, audio); },
        onError: () => {
            if (stateRef.current === "USER_SPEAKING" || stateRef.current === "PROCESSING") {
                setCallState("IDLE");
            }
        },
    });

    const askReply = () => {
        if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
        interimTextRef.current = "";
        holdInput.discard();
        if (typedText.trim()) { say(typedText.trim()); setTypedText(""); }
        void runConversationTurn();
    };

    // ── Hangup ──────────────────────────────────────

    const handleHangup = useCallback(() => {
        setCallState("ENDED");
        if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
        if (audioAbortRef.current) { audioAbortRef.current(); audioAbortRef.current = null; }
        stopCameraStream();
        if (window.speechSynthesis) window.speechSynthesis.cancel();

        const endMsg = pushChatMessage({
            sessionId: session.id, role: "user",
            content: `[我挂断了视频通话]`,
            mediaData: { callDuration: formatTime(callDuration) },
        });
        messagesRef.current = [...messagesRef.current, endMsg];
        setTimeout(() => onEnd(), 1500);
    }, [session.id, callDuration, onEnd, stopCameraStream]);

    // 通话音频会话 + 卸载兜底：不经挂断键退出时释放识别与在途播放，
    // 防止识别自动重启循环在后台无限自我重启、麦克风永不归还（详见 voice-call-screen）。
    useEffect(() => {
        setCallAudioSessionActive(true);
        return () => {
            stateRef.current = "ENDED";
            if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
            if (audioAbortRef.current) { audioAbortRef.current(); audioAbortRef.current = null; }
            setCallAudioSessionActive(false);
        };
    }, []);

    // ── Render ──────────────────────────────────────

    if (minimized) {
        return (
            <>
                <CallMiniWindow
                    image={bgImageResolved || character.avatar || ""}
                    name={character.name}
                    label={`返回与${character.name}的视频通话`}
                    message={[...subtitles].reverse().find(entry => entry.role === "assistant")}
                    onRestore={onRestore}
                />
                <TranscriptEditor hold={holdInput} />
            </>
        );
    }

    return (
        <div className="absolute inset-0 z-[100] flex flex-col bg-black text-white overflow-hidden call-keyboard-shift" style={keyboardOffsetStyle}>
            <CallTools open={toolsOpen} onOpenChange={setToolsOpen}>
                <CallVolumeControl />
                <NarrationToggle />
                <CallAmbience />
                <label className="call-tools-row">
                    <span>画面抽帧</span>
                    <select value={frameEvery} onChange={(e) => { const v = Number(e.target.value); setFrameEvery(v); localStorage.setItem("call-frame-every", String(v)); }}>
                        <option value={0}>单张</option>
                        {[0.5, 1, 2, 5].map(v => <option key={v} value={v}>每 {v} 秒</option>)}
                    </select>
                </label>
                <label className="call-tools-row">
                    <span>摄像头图片</span><span>{cameraImage ? "更换" : "选择"}</span>
                    <input type="file" accept="image/*" className="hidden" onChange={(e) => { void pickCameraImage(e.target.files?.[0]); e.target.value = ""; }} />
                </label>
                {cameraImage && (
                    <button type="button" className="call-tools-row" onClick={() => { localStorage.removeItem("call-camera-image"); setCameraImage(""); }}>移除摄像头图片</button>
                )}
                <div ref={setSpriteSlot} style={{ display: "contents" }} />
            </CallTools>
            <TranscriptEditor hold={holdInput} />

            {onMinimize && callState !== "ENDED" && (
                <button
                    type="button"
                    className="call-back-btn"
                    onClick={onMinimize}
                    aria-label="缩小通话"
                    title="缩小通话"
                >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M15 18l-6-6 6-6" />
                    </svg>
                </button>
            )}
            {/* Full-screen blurred background (character avatar) */}
            <div
                className="videocall-bg-blur"
                style={{
                    backgroundImage: bgImageResolved
                        ? `url(${bgImageResolved})`
                        : character.avatar
                            ? `url(${character.avatar})`
                            : "linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%)",
                }}
            />

            {/* Main center view (character avatar by default, swaps with self when clicked) */}
            <div className="absolute inset-0 flex items-center justify-center z-[1]">
                {pipSwapped ? (
                    cameraEnabled ? (
                        <video
                            autoPlay
                            playsInline
                            muted
                            ref={(el) => {
                                videoElRef.current = el;
                                if (el && cameraStreamRef.current && el.srcObject !== cameraStreamRef.current) {
                                    el.srcObject = cameraStreamRef.current;
                                    el.play().catch(() => {});
                                }
                            }}
                            className="w-full h-full object-cover"
                        />
                    ) : userAvatarRef.current ? (
                        <img src={userAvatarRef.current} alt={userNameRef.current} className="w-full h-full object-cover" style={{ opacity: 0.85 }} />
                    ) : (
                        <div className="w-[150px] h-[150px] rounded-full bg-[#333] flex items-center justify-center">
                            <span className="ts-60 text-[var(--c-icon)]">{userNameRef.current?.[0] || "?"}</span>
                        </div>
                    )
                ) : character.avatar ? (
                    <img
                        src={character.avatar}
                        alt={character.name}
                        className="w-full h-full object-cover transition-opacity duration-500 ease-in-out"
                        style={{
                            opacity: callState === "CONNECTING" ? 0.5 : 0.85,
                        }}
                    />
                ) : (
                    <div className="w-[150px] h-[150px] rounded-full bg-[#333] flex items-center justify-center">
                        <span className="ts-60 text-[var(--c-icon)]">{character.name?.[0] || "?"}</span>
                    </div>
                )}
            </div>

            <CallSprite hidden={pipSwapped} buttonSlot={spriteSlot} onOpen={() => setToolsOpen(false)} characterId={session.contactId} line={[...subtitles].reverse().find(entry => entry.role === "assistant")?.text} />

            {/* PIP corner (self by default, character when swapped) — click to swap */}
            <button
                type="button"
                className="videocall-self-cam"
                onClick={() => setPipSwapped((v) => !v)}
                aria-label="切换大小画面"
                title="点击切换大小画面"
            >
                {pipSwapped ? (
                    character.avatar ? (
                        <img src={character.avatar} alt={character.name} className="w-full h-full object-cover" />
                    ) : (
                        <span className="ts-18 text-[var(--c-icon)]">{character.name?.[0] || "?"}</span>
                    )
                ) : cameraEnabled ? (
                    <video
                        autoPlay
                        playsInline
                        muted
                        ref={(el) => { if (el && el !== videoElRef.current) { videoElRef.current = el; if (cameraStreamRef.current) { el.srcObject = cameraStreamRef.current; el.play().catch(() => {}); } } }}
                        className="w-full h-full object-cover"
                    />
                ) : cameraImage || userAvatarRef.current ? (
                    <img src={cameraImage || userAvatarRef.current || ""} alt={userNameRef.current} className="w-full h-full object-cover" />
                ) : (
                    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                        <circle cx="12" cy="7" r="4" />
                    </svg>
                )}
            </button>

            {/* Top info bar */}
            <div className="relative z-10 gcall-topbar gcall-topbar-video">
                <div className="gcall-topbar-title videocall-name">
                    {character.name}
                </div>
                <div
                    className="gcall-topbar-sub videocall-name"
                    {...(callState === "CONNECTING" || callState === "PROCESSING" ? { "data-anim": "" } : {})}
                >
                    {callState !== "CONNECTING" && callState !== "ENDED" ? `${formatTime(callDuration)} · ` : ""}
                    {stateLabel()}
                </div>
                {pending > 0 && (callState === "IDLE" || callState === "USER_SPEAKING") && (
                    <button type="button" className="call-reply-btn" onClick={askReply}>让对方回复</button>
                )}
            </div>

            {/* Subtitle log — scrollable */}
            <div
                ref={subtitlesScrollRef}
                className="call-subtitles-log"
            >
                {subtitles.map((sub) => (
                    <div
                        key={sub.id}
                        className="call-subtitle"
                        data-role={sub.role}
                        {...errorPress(sub.id, sub.text)}
                    >
                        {sub.role === "narration" ? sub.text : <BilingualTextBlock text={sub.text} mode="plain" className="call-subtitle-bilingual" defaultExpanded={session.collapseBilingualTranslation !== false ? false : true} />}
                    </div>
                ))}
                {interimText && callState === "USER_SPEAKING" && (
                    <div
                        className="call-subtitle"
                        data-interim=""
                    >
                        {interimText}
                    </div>
                )}
            </div>

            {cameraError && (
                <div className="videocall-toast" role="status" aria-live="polite">{cameraError}</div>
            )}

            {inputMode === "text" && callState !== "CONNECTING" && callState !== "ENDED" && (
                <form
                    className={`call-text-input-panel videocall-text-input-panel call-text-input-row${androidTextInputOnly ? " videocall-text-input-panel-android" : ""}`}
                    onSubmit={(e) => {
                        e.preventDefault();
                        handleTextSubmit();
                    }}
                >
                    <button
                        type="button"
                        onClick={askReply}
                        className="call-regenerate-btn"
                        disabled={callState !== "IDLE"}
                        aria-label="让对方回复"
                        title="让对方回复"
                    >
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M23 4v6h-6" />
                            <path d="M1 20v-6h6" />
                            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
                        </svg>
                    </button>
                    <div className="call-text-input-shell">
                        <input
                            value={typedText}
                            onChange={e => setTypedText(e.target.value)}
                            className="call-text-input"
                            placeholder={callState === "IDLE" ? "输入你想说的话..." : "稍等对方说完..."}
                            disabled={callState !== "IDLE"}
                        />
                        <button
                            type="submit"
                            className="call-text-send-btn"
                            disabled={!typedText.trim() || callState !== "IDLE"}
                            aria-label="发送"
                        >
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M12 19V5" />
                                <path d="M5 12l7-7 7 7" />
                            </svg>
                        </button>
                    </div>
                </form>
            )}

            {/* 按住说话提示/错误行 */}
            {holdToTalk && inputMode === "voice" && callState !== "CONNECTING" && callState !== "ENDED" && (
                <div className="text-center ts-12 opacity-80 px-5 relative z-[1]">
                    {holdInput.recState === "recording" ? "在听，说完自动发送"
                        : holdInput.recState === "transcribing" ? "识别中…"
                        : holdInput.error || "点一下麦克风开始免提"}
                </div>
            )}

            {/* Bottom controls */}
            <div className={callState !== "ENDED" && callState !== "CONNECTING" && !androidTextInputOnly ? "videocall-controls-gradient videocall-controls-grid" : "videocall-controls-gradient"}>
                {callState !== "ENDED" && callState !== "CONNECTING" ? androidTextInputOnly ? (
                    /* 安卓纯文字模式：去掉的只有依赖语音识别的按钮（麦克风静音、语音/文字切换）；
                       摄像头开关、切换前后摄像头、扬声器静音在安卓完全可用，保留。 */
                    <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 26, width: "100%" }}>
                        <button
                            onClick={handleCameraToggle}
                            className="ui-call-btn ui-call-btn-sm ui-call-btn-muted"
                            {...(cameraEnabled ? { "data-checked": "" } : {})}
                            aria-label={cameraEnabled ? "关闭摄像头" : "打开摄像头"}
                            title={cameraEnabled ? "摄像头开启" : "摄像头关闭"}
                        >
                            {cameraEnabled ? (
                                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M23 7l-7 5 7 5V7z" />
                                    <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                                </svg>
                            ) : (
                                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <line x1="1" y1="1" x2="23" y2="23" />
                                    <path d="M16 16V8a2 2 0 0 0-2-2h-8" />
                                    <path d="M2 7v10a2 2 0 0 0 2 2h11" />
                                    <path d="M23 7l-7 5 7 5V7z" />
                                </svg>
                            )}
                        </button>
                        <button
                            onClick={handleHangup}
                            className="ui-call-btn ui-call-btn-sm ui-call-btn-danger"
                            aria-label="挂断"
                        >
                            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" />
                                <line x1="23" y1="1" x2="1" y2="23" />
                            </svg>
                        </button>
                        <button
                            onClick={handleSwitchFacing}
                            className="ui-call-btn ui-call-btn-sm ui-call-btn-muted"
                            disabled={!cameraEnabled}
                            aria-label="切换前后摄像头"
                            title={cameraEnabled ? "切换前后摄像头" : "需先开启摄像头"}
                        >
                            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M23 4v6h-6" />
                                <path d="M1 20v-6h6" />
                                <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
                            </svg>
                        </button>
                    </div>
                ) : (
                    <>
                        {/* Row 1: mic mute (按住说话模式下改为 Aa 切换) / mic interrupt / camera toggle */}
                        {holdToTalk ? (
                            <button
                                onClick={handleInputModeToggle}
                                className="ui-call-btn ui-call-btn-sm ui-call-btn-muted"
                                aria-label={inputMode === "voice" ? "切换到文字输入" : "切换到语音输入"}
                            >
                                {inputMode === "voice" ? (
                                    <span className="ui-call-input-text-icon">Aa</span>
                                ) : (
                                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                                        <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                                        <line x1="12" y1="19" x2="12" y2="22" />
                                    </svg>
                                )}
                            </button>
                        ) : (
                            <button
                                onClick={() => setIsMuted(!isMuted)}
                                className="ui-call-btn ui-call-btn-sm ui-call-btn-muted"
                                {...(isMuted ? { "data-checked": "" } : {})}
                                aria-label={isMuted ? "取消静音麦克风" : "静音麦克风"}
                                title={isMuted ? "麦克风已静音" : "麦克风开启"}
                            >
                                {isMuted ? (
                                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <line x1="1" y1="1" x2="23" y2="23" />
                                        <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
                                        <path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2c0 .76-.13 1.48-.35 2.15" />
                                        <line x1="12" y1="19" x2="12" y2="23" /><line x1="8" y1="23" x2="16" y2="23" />
                                    </svg>
                                ) : (
                                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                                        <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                                        <line x1="12" y1="19" x2="12" y2="22" />
                                    </svg>
                                )}
                            </button>
                        )}

                        <button
                            className="ui-call-mic"
                            {...(holdToTalk && inputMode === "voice" ? { style: { touchAction: "none" as const } } : {})}
                            data-state={
                                inputMode === "text" ? "text"
                                    : holdToTalk
                                        ? (holdInput.recState === "recording" ? "speaking" : callState === "IDLE" ? "idle" : "busy")
                                    : callState === "USER_SPEAKING" ? "speaking"
                                    : callState === "IDLE" ? (isMuted ? "idle-muted" : "idle")
                                    : "busy"
                            }
                            aria-label={
                                holdToTalk
                                    ? (inputMode === "text" ? "切换到语音输入" : "开启或关闭免提")
                                    : androidTextInputOnly ? "文字输入" : inputMode === "voice" ? "切换到文字输入" : "切换到语音输入"
                            }
                            title={
                                holdToTalk
                                    ? (inputMode === "text" ? "切换到语音输入" : "开启或关闭免提")
                                    : androidTextInputOnly ? "安卓浏览器使用文字输入" : inputMode === "voice" ? "切换到文字输入" : "切换到语音输入"
                            }
                            {...(holdToTalk && inputMode === "voice"
                                ? holdInput.pressHandlers
                                : { onClick: handleInputModeToggle })}
                        >
                            {inputMode === "text" ? (
                                <span className="ui-call-input-text-icon">Aa</span>
                            ) : (
                                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                                    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                                    <line x1="12" y1="19" x2="12" y2="22" />
                                </svg>
                            )}
                        </button>

                        <button
                            onClick={handleCameraToggle}
                            className="ui-call-btn ui-call-btn-sm ui-call-btn-muted"
                            {...(cameraEnabled ? { "data-checked": "" } : {})}
                            aria-label={cameraEnabled ? "关闭摄像头" : "打开摄像头"}
                            title={cameraEnabled ? "摄像头开启" : "摄像头关闭"}
                        >
                            {cameraEnabled ? (
                                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M23 7l-7 5 7 5V7z" />
                                    <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                                </svg>
                            ) : (
                                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <line x1="1" y1="1" x2="23" y2="23" />
                                    <path d="M16 16V8a2 2 0 0 0-2-2h-8" />
                                    <path d="M2 7v10a2 2 0 0 0 2 2h11" />
                                    <path d="M23 7l-7 5 7 5V7z" />
                                </svg>
                            )}
                        </button>

                        {/* Row 2: speaker mute / hangup / switch cam */}
                        <button
                            onClick={() => setIsSpeakerMuted((v) => !v)}
                            className="ui-call-btn ui-call-btn-sm ui-call-btn-muted"
                            {...(isSpeakerMuted ? { "data-checked": "" } : {})}
                            aria-label={isSpeakerMuted ? "取消扬声器静音" : "静音扬声器"}
                            title={isSpeakerMuted ? "扬声器已静音" : "扬声器开启"}
                        >
                            {isSpeakerMuted ? (
                                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                                    <line x1="23" y1="9" x2="17" y2="15" />
                                    <line x1="17" y1="9" x2="23" y2="15" />
                                </svg>
                            ) : (
                                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                                    <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07" />
                                </svg>
                            )}
                        </button>

                        <button
                            onClick={handleHangup}
                            className="ui-call-btn ui-call-btn-sm ui-call-btn-danger"
                            aria-label="挂断"
                        >
                            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" />
                                <line x1="23" y1="1" x2="1" y2="23" />
                            </svg>
                        </button>

                        <button
                            onClick={handleSwitchFacing}
                            className="ui-call-btn ui-call-btn-sm ui-call-btn-muted"
                            disabled={!cameraEnabled}
                            aria-label="切换前后摄像头"
                            title={cameraEnabled ? "切换前后摄像头" : "需先开启摄像头"}
                        >
                            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M23 4v6h-6" />
                                <path d="M1 20v-6h6" />
                                <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
                            </svg>
                        </button>
                    </>
                ) : callState === "CONNECTING" && initiator === "character" ? (
                    /* Incoming call: accept + decline */
                    <>
                        <button
                            onClick={() => {
                                pushChatMessage({ sessionId: session.id, role: "user", content: `[我拒绝了视频通话]` });
                                onEnd();
                            }}
                            className="ui-call-btn ui-call-btn-danger"
                        >
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" />
                                <line x1="23" y1="1" x2="1" y2="23" />
                            </svg>
                        </button>
                        <button
                            onClick={() => setCallState("IDLE")}
                            className="ui-call-btn ui-call-btn-success"
                        >
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                            </svg>
                        </button>
                    </>
                ) : callState === "CONNECTING" ? (
                    /* User-initiated: show cancel only */
                    <button
                        onClick={() => {
                            pushChatMessage({ sessionId: session.id, role: "user", content: `[我取消了视频通话]` });
                            onEnd();
                        }}
                        className="ui-call-btn ui-call-btn-danger"
                    >
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" />
                            <line x1="23" y1="1" x2="1" y2="23" />
                        </svg>
                    </button>
                ) : (
                    <div className="ts-14 opacity-70">通话已结束</div>
                )}
            </div>

            {!androidTextInputOnly && showSttWarning && (
                <CallSttWarningDialog
                    onClose={() => setShowSttWarning(false)}
                    onNeverShow={handleNeverShowSttWarning}
                />
            )}

        </div>
    );
}
