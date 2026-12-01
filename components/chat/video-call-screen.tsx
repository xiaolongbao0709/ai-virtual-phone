"use client";

import { useState, useRef, useEffect, useCallback } from "react";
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
import { suspendKeepAliveForCall, resumeKeepAliveAfterCall } from "@/lib/use-weixin-bridge";
import { BilingualTextBlock } from "./message-bubble";
import { splitBilingualText } from "@/lib/bilingual-text";
import type { Character } from "@/lib/character-types";
import { useCallKeyboardOffsetStyle } from "./use-call-keyboard-offset";
import { CallSttWarningDialog, hideCallSttWarningPermanently, isCallSttWarningHidden } from "./call-stt-warning-dialog";
import { isAndroidBrowser, isIOSDevice } from "./voice-input-platform";
import { CallVolumeControl } from "./call-volume-control";
import { startIncomingCallVibration } from "@/lib/call-vibration";
import { useCallReplyQueue, CALL_REPLY_QUEUE_LIMIT } from "./use-call-reply-queue";
import { useCallAutoChat } from "./use-call-auto-chat";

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
    role: "user" | "assistant";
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
    const [subtitles, setSubtitles] = useState<SubtitleEntry[]>([]);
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

    const captureCameraFrame = useCallback((): string | null => {
        const video = videoElRef.current;
        if (!cameraEnabledRef.current || !video || !video.videoWidth || !video.videoHeight) return null;
        try {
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
                    mediaData: part.mediaData,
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

    // ── Full conversation turn ──────────────────────

    // 自动搭话的回报通道：runConversationTurn 定义在 hook 之前，直接用 hook 返回值会踩 TDZ（坑 6），
    // 这里用 ref 中转，hook 初始化后再把函数塞进来（坑 7 的同一套模式）
    const autoChatNotifyRef = useRef<((hadContent: boolean) => void) | null>(null);
    const autoChatUserSpokeRef = useRef<(() => void) | null>(null);

    const runConversationTurn = useCallback(async (userText?: string) => {
        if (userText) {
            const userMsg = pushChatMessage({ sessionId: session.id, role: "user", content: userText });
            messagesRef.current = [...messagesRef.current, userMsg];
            setSubtitles(prev => [...prev, { id: userMsg.id, role: "user", text: userText }]);
        }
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
            const displayText = cleanParts.join("\n");
            const speechText = stripBilingualForSpeech(displayText);

            if (!displayText) {
                // 这轮没说出内容 → 自动搭话退避（坑 17）
                autoChatNotifyRef.current?.(false);
                setCallState("IDLE");
                return;
            }
            autoChatNotifyRef.current?.(true);

            setSubtitles(prev => [...prev, { id: `ai-${Date.now()}`, role: "assistant", text: displayText }]);

            // 缩小为悬浮窗期间收到的回复：只静默记录文字，不播放语音
            if (minimizedRef.current) {
                setCallState("IDLE");
                return;
            }

            setCallState("AI_SPEAKING");

            const voiceConfig = resolveVoiceConfig(session.contactId);
            if (voiceConfig && !isSpeakerMutedRef.current) {
                try {
                    const audioBlob = await synthesizeSpeech(speechText, voiceConfig);
                    if (stateRef.current === "ENDED") return;
                    if (audioBlob && !isSpeakerMutedRef.current) {
                        const { promise, abort } = playCallAudio(audioBlob);
                        audioAbortRef.current = abort;
                        await promise;
                        audioAbortRef.current = null;
                    }
                } catch (e) { console.warn("[VideoCall] TTS failed:", e); }
            }

            if (stateRef.current !== "ENDED") setCallState("IDLE");
        } catch (error: any) {
            if (stateRef.current !== "ENDED") {
                setSubtitles(prev => [...prev, { id: `err-${Date.now()}`, role: "assistant", text: `⚠️ ${error?.message || "发送失败"}` }]);
                setCallState("IDLE");
            }
        }
    }, [session, processAIResponse, captureCameraFrame, playCallAudio]);

    // ── 消息排队补发（坑 13：忙时不再"空发"）────────

    const { pendingCount, enqueue, clear: clearReplyQueue } = useCallReplyQueue({
        callState,
        send: (text) => runConversationTurn(text),
    });
    const [queueRejectedAt, setQueueRejectedAt] = useState(0);

    useEffect(() => {
        if (!queueRejectedAt) return;
        const timer = setTimeout(() => setQueueRejectedAt(0), 2500);
        return () => clearTimeout(timer);
    }, [queueRejectedAt]);

    // ── 自动搭话（坑 17）──────────────────────────

    const {
        config: autoChatConfig,
        spokenCount: autoChatSpokenCount,
        setEnabled: setAutoChatEnabled,
        notifyUserSpoke,
        notifyTurnResult,
    } = useCallAutoChat({
        callState,
        minimized,
        trigger: () => { void runConversationTurn(); },
    });

    useEffect(() => {
        autoChatNotifyRef.current = notifyTurnResult;
        autoChatUserSpokeRef.current = notifyUserSpoke;
    }, [notifyTurnResult, notifyUserSpoke]);

    /** 所有「用户主动说一句」的入口统一走这里：空闲直发，忙时入队，队满拒收 */
    const submitUserTurn = useCallback((raw: string): boolean => {
        const text = raw.trim();
        if (!text) return false;
        if (stateRef.current === "ENDED") return false;
        const result = enqueue(text);
        if (result === "rejected") {
            setQueueRejectedAt(Date.now());
            return false;
        }
        autoChatUserSpokeRef.current?.();
        return true;
    }, [enqueue]);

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
                if (text.trim()) submitUserTurn(text.trim());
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
                    if (fallback.trim()) submitUserTurn(fallback.trim());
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
    }, [androidTextInputOnly, holdToTalk, submitUserTurn, session.contactId, showSttCompatibilityWarning]);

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
    }, [androidTextInputOnly, holdToTalk, callState, isMuted, inputMode, minimized, startListening]);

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
        if (!text) return;
        if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
        // 忙时入队，排队成功才清空输入框；队满则保留原文并提示
        if (submitUserTurn(text)) setTypedText("");
    }, [typedText, submitUserTurn]);

    // 输入框左侧的"重回"键：不发送新内容，直接让对方基于当前上下文重新回复一次
    const handleRegenerate = useCallback(() => {
        if (callState !== "IDLE") return;
        if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
        runConversationTurn();
    }, [callState, runConversationTurn]);

    // 按住说话（非 iOS）：按下录音，松开转写后走对话轮
    const holdInput = useHoldToTalk({
        characterId: session.contactId,
        canStart: () => stateRef.current === "IDLE",
        onRecordingStart: () => {
            setInterimText("");
            if (stateRef.current === "IDLE") setCallState("USER_SPEAKING");
        },
        onTranscribeStart: () => {
            if (stateRef.current === "USER_SPEAKING") setCallState("PROCESSING");
        },
        onTranscript: (text) => { submitUserTurn(text); },
        onError: () => {
            if (stateRef.current === "USER_SPEAKING" || stateRef.current === "PROCESSING") {
                setCallState("IDLE");
            }
        },
    });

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

        // 挂断清空待发队列，避免残留到下一通电话
        clearReplyQueue();

        setTimeout(() => onEnd(), 1500);
    }, [session.id, callDuration, onEnd, stopCameraStream, clearReplyQueue]);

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
            <button
                type="button"
                className="call-mini-window"
                style={{ backgroundImage: `url(${bgImageResolved || character.avatar || ""})` }}
                onClick={onRestore}
                aria-label={`返回与${character.name}的视频通话`}
                title="点击返回通话"
            >
                <span className="call-mini-window-overlay" />
                <span className="call-mini-window-name">{character.name}</span>
                {pendingCount > 0 && (
                    <span
                        className="call-mini-window-pending"
                        style={{
                            position: "absolute",
                            top: 4,
                            right: 4,
                            minWidth: 18,
                            height: 18,
                            padding: "0 5px",
                            borderRadius: 9,
                            background: "rgba(255,59,48,0.95)",
                            color: "#fff",
                            fontSize: 11,
                            lineHeight: "18px",
                            textAlign: "center",
                            fontWeight: 600,
                        }}
                    >
                        待发 {pendingCount}
                    </span>
                )}
            </button>
        );
    }

    return (
        <div className="absolute inset-0 z-[100] flex flex-col bg-black text-white overflow-hidden call-keyboard-shift" style={keyboardOffsetStyle}>
            <CallVolumeControl />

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
                ) : userAvatarRef.current ? (
                    <img src={userAvatarRef.current} alt={userNameRef.current} className="w-full h-full object-cover" />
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
                {/* 排队可见化：忙时发的消息不会消失，用户要看得见它在等 */}
                {(pendingCount > 0 || queueRejectedAt > 0) && (
                    <div
                        role="status"
                        className="call-queue-strip"
                        style={{
                            marginTop: 6,
                            padding: "3px 10px",
                            borderRadius: 999,
                            background: "rgba(0,0,0,0.42)",
                            color: queueRejectedAt > 0 ? "#ffd60a" : "rgba(255,255,255,0.92)",
                            fontSize: 12,
                            lineHeight: "18px",
                        }}
                    >
                        {queueRejectedAt > 0
                            ? `待发已满（最多 ${CALL_REPLY_QUEUE_LIMIT} 条），等对方说完再发`
                            : `对方说完就发 · 还有 ${pendingCount} 条`}
                    </div>
                )}
                {/* 自动搭话开关：会花 API 额度，默认关，必须用户自己开（坑 17 防失控） */}
                {callState !== "CONNECTING" && callState !== "ENDED" && (
                    <button
                        type="button"
                        onClick={() => setAutoChatEnabled(!autoChatConfig.enabled)}
                        aria-pressed={autoChatConfig.enabled}
                        title={
                            autoChatConfig.enabled
                                ? `每 ${autoChatConfig.minSeconds}~${autoChatConfig.maxSeconds} 秒没说话就让它找话，本次已主动开口 ${autoChatSpokenCount} 次`
                                : "开启后，你一段时间不说话，对方会自己找话"
                        }
                        style={{
                            marginTop: 4,
                            padding: "2px 9px",
                            borderRadius: 999,
                            fontSize: 11,
                            lineHeight: "18px",
                            border: "1px solid rgba(255,255,255,0.35)",
                            background: autoChatConfig.enabled ? "rgba(52,199,89,0.85)" : "rgba(0,0,0,0.35)",
                            color: "#fff",
                        }}
                    >
                        {autoChatConfig.enabled ? `自动搭话 开 · 已说 ${autoChatSpokenCount}` : "自动搭话 关"}
                    </button>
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
                    >
                        <BilingualTextBlock text={sub.text} mode="plain" className="call-subtitle-bilingual" defaultExpanded={session.collapseBilingualTranslation !== false ? false : true} />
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
                        onClick={handleRegenerate}
                        className="call-regenerate-btn"
                        disabled={callState !== "IDLE"}
                        aria-label="让对方重新回复"
                        title="让对方重新回复"
                    >
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M23 4v6h-6" />
                            <path d="M1 20v-6h6" />
                            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
                        </svg>
                    </button>
                    <div className="call-text-input-shell">
                        {/* 忙时也允许输入：消息会入队，等对方说完自动补发（坑 13） */}
                        <input
                            value={typedText}
                            onChange={e => setTypedText(e.target.value)}
                            className="call-text-input"
                            placeholder={callState === "IDLE" ? "输入你想说的话..." : "对方说完就发..."}
                        />
                        <button
                            type="submit"
                            className="call-text-send-btn"
                            disabled={!typedText.trim()}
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
                    {holdInput.recState === "recording" ? "松开发送"
                        : holdInput.recState === "transcribing" ? "识别中…"
                        : holdInput.error || "按住麦克风说话"}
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
                                    ? (inputMode === "text" ? "切换到语音输入" : "按住说话")
                                    : androidTextInputOnly ? "文字输入" : inputMode === "voice" ? "切换到文字输入" : "切换到语音输入"
                            }
                            title={
                                holdToTalk
                                    ? (inputMode === "text" ? "切换到语音输入" : "按住说话")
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
