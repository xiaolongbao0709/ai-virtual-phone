"use client";

// 通话「按住说话」共享逻辑（非 iOS 通话输入方案，三个通话界面共用）。
// 按下开始录音，松开停止并送云端转写，太短视为误触直接丢弃。
// 卸载时自动取消录音并释放麦克风。

import { useCallback, useEffect, useRef, useState } from "react";
import {
    resolveCloudSttConfig,
    startCallRecording,
    transcribeAudioBlob,
    type ActiveCallRecording,
} from "@/lib/stt-cloud";
import { queueCallAudio } from "@/lib/call-audio";

export type HoldToTalkRecState = "idle" | "recording" | "transcribing";

const MIN_RECORDING_MS = 400;

export type HoldToTalkOptions = {
    /** 用于按角色绑定解析识别配置 */
    characterId?: string;
    /** 当前是否允许开始录音（如通话状态是否 IDLE） */
    canStart: () => boolean;
    /** 返回 false（如切到文字输入）时关闭免提 */
    enabled: () => boolean;
    /** 录音真正开始（麦克风已打开） */
    onRecordingStart?: () => void;
    /** 松手后进入转写阶段 */
    onTranscribeStart?: () => void;
    /** 转写成功，text 非空 */
    onTranscript: (text: string, audio?: Blob) => void;
    /** 录音/转写失败或被丢弃（太短、没声音）。UI 应回到待命态 */
    onError?: (message: string) => void;
};

export type HoldToTalkHandle = {
    recState: HoldToTalkRecState;
    error: string;
    /** 等待确认的识别文字，null 表示没有 */
    draft: string | null;
    setDraft: (text: string) => void;
    sendDraft: () => void;
    cancelDraft: () => void;
    /** 丢弃正在录的这一段（不关免提） */
    discard: () => void;
    /** 铺到按钮上的指针事件（含防止长按弹菜单） */
    pressHandlers: {
        onPointerDown: (e: React.PointerEvent) => void;
        onPointerUp: (e: React.PointerEvent) => void;
        onPointerCancel: (e: React.PointerEvent) => void;
        onContextMenu: (e: React.MouseEvent) => void;
    };
};

export function useHoldToTalk(options: HoldToTalkOptions): HoldToTalkHandle {
    const [recState, setRecState] = useState<HoldToTalkRecState>("idle");
    const [error, setError] = useState("");
    const recordingRef = useRef<ActiveCallRecording | null>(null);
    const startedAtRef = useRef(0);
    const startingRef = useRef(false);
    const [draft, setDraft] = useState<string | null>(null);
    const autoRef = useRef(false);
    const audioRef = useRef<Blob | null>(null);
    const busyRef = useRef(false);
    const silenceRef = useRef<(spoke: boolean) => void>(() => {});
    const mountedRef = useRef(true);
    const optionsRef = useRef(options);
    optionsRef.current = options;

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            recordingRef.current?.cancel();
            recordingRef.current = null;
        };
    }, []);

    const fail = useCallback((message: string) => {
        if (!mountedRef.current) return;
        setRecState("idle");
        setError(message);
        optionsRef.current.onError?.(message);
    }, []);

    const handlePress = useCallback(async () => {
        if (startingRef.current || recordingRef.current || busyRef.current) return;
        if (!optionsRef.current.canStart()) return;
        setError("");
        startingRef.current = true;
        try {
            const recording = await startCallRecording(spoke => silenceRef.current(spoke));
            startingRef.current = false;
            if (!mountedRef.current || !autoRef.current) { recording.cancel(); return; }
            recordingRef.current = recording;
            startedAtRef.current = Date.now();
            setRecState("recording");
            optionsRef.current.onRecordingStart?.();
        } catch (e) {
            startingRef.current = false;
            autoRef.current = false;
            fail(e instanceof Error ? e.message : String(e));
        }
    }, [fail]);

    const handleRelease = useCallback(async () => {
        const recording = recordingRef.current;
        if (!recording) return;
        recordingRef.current = null;

        const heldMs = Date.now() - startedAtRef.current;
        if (heldMs < MIN_RECORDING_MS) {
            recording.cancel();
            fail("说话时间太短，请按住说完再松开");
            return;
        }

        busyRef.current = true;
        setRecState("transcribing");
        optionsRef.current.onTranscribeStart?.();
        try {
            const blob = await recording.stop();
            if (!blob) { fail("没有录到声音"); return; }
            const config = resolveCloudSttConfig(optionsRef.current.characterId);
            if (!config) { fail("未找到可用的语音识别配置"); return; }
            const text = await transcribeAudioBlob(blob, config);
            if (!mountedRef.current) return;
            setRecState("idle");
            if (!text.trim()) { fail(""); return; } // 噪音：继续听
            setError("");
            audioRef.current = blob;
            setDraft(text.trim()); // 先让用户核对
        } catch (e) {
            autoRef.current = false; // 接口出错时停下，避免反复请求
            fail(e instanceof Error ? e.message : String(e));
        } finally {
            busyRef.current = false;
        }
    }, [fail]);

    const discard = useCallback(() => {
        if (!recordingRef.current) return;
        recordingRef.current.cancel();
        recordingRef.current = null;
        fail(""); // 让界面回到待命
    }, [fail]);

    silenceRef.current = spoke => { if (spoke) void handleRelease(); else discard(); };

    useEffect(() => {
        const timer = window.setInterval(() => {
            if (!autoRef.current) return;
            if (!optionsRef.current.enabled()) { autoRef.current = false; discard(); return; }
            void handlePress();
        }, 500);
        return () => { autoRef.current = false; window.clearInterval(timer); };
    }, [handlePress, discard]);

    return {
        recState,
        error,
        draft,
        setDraft,
        discard,
        sendDraft: () => {
            const text = draft?.trim();
            setDraft(null);
            const audio = audioRef.current;
            audioRef.current = null;
            if (!text) { fail(""); return; }
            void (async () => {
                if (audio) await queueCallAudio(audio, text);
                optionsRef.current.onTranscript(text, audio || undefined);
            })();
        },
        cancelDraft: () => { setDraft(null); fail(""); },
        pressHandlers: {
            onPointerDown: (e) => {
                e.preventDefault();
                autoRef.current = !autoRef.current;
                if (autoRef.current) void handlePress(); else discard();
            },
            onPointerUp: (e) => { e.preventDefault(); },
            onPointerCancel: (e) => { e.preventDefault(); },
            onContextMenu: (e) => { e.preventDefault(); },
        },
    };
}
