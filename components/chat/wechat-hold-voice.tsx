"use client";

// 微信界面：空输入框长按录音 → 识别成文字 → 核对编辑 → 发语音条或填回输入框

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./wechat-hold-voice.css";
import { getSttChoice, listSttOptions, resolveCloudSttConfig, setSttChoice, startCallRecording, transcribeAudioBlob, type ActiveCallRecording } from "@/lib/stt-cloud";

const HOLD_MS = 400;
const MAX_MS = 55_000;
const CANCEL_PX = 70; // 上滑超过这个距离松手 = 取消

type Edit = { kind: "edit"; text: string; audio: string; hint: string; seconds: number };

type Phase =
    | { kind: "idle" }
    | { kind: "recording"; cancel: boolean }
    | { kind: "working" }
    | { kind: "rerecord"; previous: Edit }
    | Edit;

type Options = {
    enabled: boolean;
    characterId?: string;
    onSendVoice: (text: string, audioDataUrl: string, seconds: number) => boolean;
    /** 弹窗挂载到哪个容器，默认微信聊天室 */
    host?: string;
    onUseText: (text: string) => void;
    onToast: (message: string) => void;
};

const toDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("录音读取失败"));
    reader.readAsDataURL(blob);
});

export function useWechatHoldVoice(options: Options) {
    const [sttId, setSttId] = useState("");
    const [phase, setPhase] = useState<Phase>({ kind: "idle" });
    const optionsRef = useRef(options);
    optionsRef.current = options;
    const cleanupRef = useRef<() => void>(() => {});
    const aliveRef = useRef(true);
    useEffect(() => {
        aliveRef.current = true;
        return () => { aliveRef.current = false; cleanupRef.current(); };
    }, []);

    const recognize = async (blob: Blob) => {
        const config = resolveCloudSttConfig(optionsRef.current.characterId);
        if (!config) return { text: "", hint: "还没有配置语音识别，请手动输入内容" };
        try {
            const text = (await transcribeAudioBlob(blob, config)).trim();
            return { text, hint: text ? "" : "没有识别出文字，请手动输入" };
        } catch (err) {
            return { text: "", hint: `识别失败：${err instanceof Error ? err.message : String(err)}` };
        }
    };
    const retry = async () => {
        if (phase.kind !== "edit") return;
        const previous = phase;
        setPhase({ kind: "working" });
        const result = await recognize(await (await fetch(previous.audio)).blob());
        // 这次没识别出来时保留原来的文字
        if (aliveRef.current) setPhase({ ...previous, hint: result.hint, text: result.text || previous.text });
    };

    // 弹窗里的重录：点一下开始，再点停止
    const stopRef = useRef<(keep: boolean) => void>(() => {});
    const rerecord = async (previous: Edit) => {
        setPhase({ kind: "rerecord", previous });
        let stopped = false;
        stopRef.current = () => { stopped = true; setPhase(previous); };
        try {
            const recording = await startCallRecording();
            if (stopped || !aliveRef.current) { recording.cancel(); return; }
            const startedAt = Date.now();
            let maxTimer = 0;
            const stop = async (keep: boolean) => {
                if (stopped) return;
                stopped = true;
                window.clearTimeout(maxTimer);
                if (!keep) { recording.cancel(); setPhase(previous); return; }
                const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
                setPhase({ kind: "working" });
                try {
                    const blob = await recording.stop();
                    if (!blob) throw new Error("没有录到声音");
                    const audio = await toDataUrl(blob);
                    const result = await recognize(blob);
                    if (aliveRef.current) setPhase({ kind: "edit", audio, seconds, ...result });
                } catch (err) {
                    if (aliveRef.current) setPhase({ ...previous, hint: err instanceof Error ? err.message : "重录失败" });
                }
            };
            stopRef.current = keep => void stop(keep);
            maxTimer = window.setTimeout(() => void stop(true), MAX_MS);
            cleanupRef.current = () => { stopped = true; window.clearTimeout(maxTimer); recording.cancel(); };
        } catch (err) {
            setPhase({ ...previous, hint: err instanceof Error ? err.message : "无法录音" });
        }
    };

    const onPointerDown = (e: React.PointerEvent<HTMLTextAreaElement>) => {
        if (!optionsRef.current.enabled || phase.kind !== "idle" || e.button !== 0) return;
        const input = e.currentTarget;
        const startX = e.clientX, startY = e.clientY;
        let recording: ActiveCallRecording | null = null;
        let released = false, cancel = false, maxTimer = 0, startedAt = 0;

        const unbind = () => {
            window.clearTimeout(holdTimer);
            window.clearTimeout(maxTimer);
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            window.removeEventListener("pointercancel", abort);
        };
        const finish = async () => {
            released = true;
            unbind();
            const current = recording;
            recording = null;
            if (!current) return; // 还没开始录：就是普通点击
            if (cancel) { current.cancel(); setPhase({ kind: "idle" }); return; }
            setPhase({ kind: "working" });
            setSttId(getSttChoice());
            try {
                const blob = await current.stop();
                if (!blob) throw new Error("没有录到声音");
                const audio = await toDataUrl(blob);
                const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
                const { text, hint } = await recognize(blob);
                if (aliveRef.current) setPhase({ kind: "edit", text, audio, hint, seconds });
            } catch (err) {
                if (!aliveRef.current) return;
                setPhase({ kind: "idle" });
                optionsRef.current.onToast(err instanceof Error ? err.message : "录音失败");
            }
        };
        const abort = () => { cancel = true; void finish(); };
        const up = () => void finish();
        const move = (ev: PointerEvent) => {
            if (!recording) {
                if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 12) { released = true; unbind(); }
                return;
            }
            const next = startY - ev.clientY > CANCEL_PX;
            if (next !== cancel) { cancel = next; setPhase({ kind: "recording", cancel }); }
        };
        const holdTimer = window.setTimeout(async () => {
            input.blur(); // 录音时不弹键盘
            try {
                const started = await startCallRecording();
                if (released || !aliveRef.current) { started.cancel(); return; }
                recording = started;
                startedAt = Date.now();
                maxTimer = window.setTimeout(up, MAX_MS);
                navigator.vibrate?.(30);
                setPhase({ kind: "recording", cancel: false });
            } catch (err) {
                unbind();
                optionsRef.current.onToast(err instanceof Error ? err.message : "无法录音");
            }
        }, HOLD_MS);
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
        window.addEventListener("pointercancel", abort);
        cleanupRef.current = () => { released = true; unbind(); recording?.cancel(); recording = null; };
    };

    const close = () => setPhase({ kind: "idle" });
    const host = typeof document === "undefined" ? null : document.querySelector(options.host ?? ".chat-room-wrapper.chat-wechat") ?? document.body;

    const overlay = phase.kind === "idle" || !host ? null : createPortal(
        phase.kind === "rerecord" ? (
            <div className="modal-overlay" data-ui="modal">
                <div className="modal-dialog" data-ui="modal-dialog">
                    <div className="modal-title text-center">正在重录</div>
                    <div className="flex gap-2 w-full mt-4">
                        <button type="button" className="ui-btn ui-btn-ghost ui-btn-bordered-ghost flex-1" onClick={() => stopRef.current(false)}>保留原来的</button>
                        <button type="button" className="ui-btn ui-btn-success flex-1" onClick={() => stopRef.current(true)}>停止</button>
                    </div>
                </div>
            </div>
        ) : phase.kind === "edit" ? (
            <div className="modal-overlay" data-ui="modal">
                <div className="modal-dialog" data-ui="modal-dialog">
                    <div className="modal-title text-center">语音消息</div>
                    {phase.hint && <p className="ts-12 text-[var(--c-icon)] mt-2">{phase.hint}</p>}
                    {listSttOptions().length > 0 && (
                        <div className="flex gap-2 w-full mt-3">
                            <select className="ui-input flex-1 min-w-0 ts-12" aria-label="语音识别接口" value={sttId}
                                onChange={e => { setSttId(e.target.value); setSttChoice(e.target.value); }}>
                                <option value="">自动选择接口</option>
                                {listSttOptions().map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                            </select>
                            <button type="button" className="ui-btn ui-btn-ghost ui-btn-bordered-ghost" onClick={() => void retry()}>重新识别</button>
                        </div>
                    )}
                    <textarea className="voice-text-mode-input mt-3" rows={4} value={phase.text} placeholder="语音条内容..." aria-label="语音条内容"
                        onChange={e => setPhase({ ...phase, text: e.target.value })} />
                    <audio controls src={phase.audio} style={{ width: "100%", marginTop: 8 }} />
                    <button type="button" className="ui-btn ui-btn-ghost w-full mt-1" onClick={() => void rerecord(phase)}>重录</button>
                    <div className="flex gap-2 w-full mt-3">
                        <button type="button" className="ui-btn ui-btn-ghost ui-btn-bordered-ghost flex-1" onClick={close}>取消</button>
                        <button type="button" className="ui-btn ui-btn-ghost ui-btn-bordered-ghost flex-1" disabled={!phase.text.trim()}
                            onClick={() => { optionsRef.current.onUseText(phase.text.trim()); close(); }}>转文字</button>
                        <button type="button" className="ui-btn ui-btn-success flex-1" disabled={!phase.text.trim()}
                            onClick={() => { if (optionsRef.current.onSendVoice(phase.text.trim(), phase.audio, phase.seconds)) close(); }}>发语音</button>
                    </div>
                </div>
            </div>
        ) : (
            <div className="wx-hold-tip" role="status" data-cancel={phase.kind === "recording" && phase.cancel ? "" : undefined}>
                {phase.kind === "working" ? "识别中..." : phase.cancel ? "松开手指，取消发送" : "正在录音，松开结束，上滑取消"}
            </div>
        ), host);

    return {
        overlay,
        inputProps: {
            onPointerDown,
            onContextMenu: (e: React.MouseEvent) => { if (options.enabled) e.preventDefault(); },
            style: options.enabled ? { touchAction: "none", userSelect: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none" } as React.CSSProperties : undefined,
        },
    };
}
