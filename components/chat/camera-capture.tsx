"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { compressImage, pickPhotos, type PickedPhoto } from "@/lib/chat-image-utils";

const LIVE_MS = 2500;
const round: React.CSSProperties = { padding: "10px 16px", borderRadius: 99, background: "rgba(255,255,255,.18)" };

/** 应用内相机。网页拿不到系统相机的实况，所以开启实况时自己录快门后的一小段 */
export function CameraCapture({ onSend, onClose }: { onSend: (photos: PickedPhoto[]) => void; onClose: () => void }) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const stream = useRef<MediaStream | null>(null);
    const recorder = useRef<MediaRecorder | null>(null);
    const timer = useRef<number | undefined>(undefined);
    const alive = useRef(true);
    const [facing, setFacing] = useState<"environment" | "user">("environment");
    const [live, setLive] = useState(true);
    const [ready, setReady] = useState(false);
    const [recording, setRecording] = useState(false);
    const [shot, setShot] = useState<PickedPhoto | null>(null);
    const [preview, setPreview] = useState("");
    const [error, setError] = useState("");

    useEffect(() => {
        alive.current = true;
        return () => { alive.current = false; window.clearTimeout(timer.current); };
    }, []);

    // 拍完就关摄像头，重拍时再打开
    useEffect(() => {
        if (shot) return;
        let cancelled = false;
        setReady(false);
        setError("");
        (async () => {
            const video = { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 960 } };
            try {
                // 实况带声音；麦克风被拒绝时只录画面
                const next = await navigator.mediaDevices.getUserMedia({ video, audio: live })
                    .catch(() => navigator.mediaDevices.getUserMedia({ video }));
                if (cancelled) return next.getTracks().forEach(t => t.stop());
                stream.current = next;
                if (live && !next.getAudioTracks().length) setError("没拿到麦克风权限，这张实况不会有声音");
                if (videoRef.current) videoRef.current.srcObject = next;
            } catch {
                if (!cancelled) setError("打不开相机。请检查相机权限，或用下面的系统相机。");
            }
        })();
        return () => { cancelled = true; stream.current?.getTracks().forEach(t => t.stop()); stream.current = null; };
    }, [facing, live, shot]);

    useEffect(() => {
        if (!shot?.video) return setPreview("");
        const url = URL.createObjectURL(shot.video);
        setPreview(url);
        return () => URL.revokeObjectURL(url);
    }, [shot]);

    function shoot() {
        const el = videoRef.current;
        if (!el?.videoWidth || !stream.current) return;
        const canvas = document.createElement("canvas");
        canvas.width = el.videoWidth;
        canvas.height = el.videoHeight;
        canvas.getContext("2d")!.drawImage(el, 0, 0);
        const image = canvas.toDataURL("image/jpeg", 0.85);
        if (!live || typeof MediaRecorder === "undefined") return setShot({ image });
        try {
            const chunks: Blob[] = [];
            const rec = new MediaRecorder(stream.current, { videoBitsPerSecond: 1_500_000 });
            rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
            rec.onstop = () => {
                if (!alive.current) return;
                setRecording(false);
                setShot({ image, video: chunks.length ? new Blob(chunks, { type: rec.mimeType }) : undefined });
            };
            recorder.current = rec;
            rec.start();
            setRecording(true);
            timer.current = window.setTimeout(() => rec.state !== "inactive" && rec.stop(), LIVE_MS);
        } catch {
            setShot({ image });
        }
    }

    async function fromSystem(files: File[]) {
        try {
            const picked = await pickPhotos(files);
            if (picked[0]) setShot({ ...picked[0], image: picked[0].image || await compressImage(files[0]) });
        } catch (e) {
            setError(e instanceof Error ? e.message : "读取照片失败");
        }
    }

    return createPortal(
        <div role="dialog" aria-modal="true" aria-label="拍照" style={{ position: "fixed", inset: 0, zIndex: 9400, display: "flex", flexDirection: "column", background: "#000", color: "#fff", paddingTop: "env(safe-area-inset-top, 0px)", paddingBottom: "env(safe-area-inset-bottom, 0px)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", padding: 12 }}>
                <button type="button" onClick={onClose} style={round}>关闭</button>
                {!shot && <button type="button" aria-pressed={live} disabled={recording} onClick={() => setLive(!live)} style={{ ...round, color: live ? "#ffd60a" : "#fff" }}>实况{live ? "开" : "关"}</button>}
            </div>
            <div style={{ flex: 1, minHeight: 0, position: "relative" }}>
                {shot
                    ? preview
                        ? <video src={preview} poster={shot.image} autoPlay loop controls playsInline style={{ width: "100%", height: "100%", objectFit: "contain" }} />
                        : <img src={shot.image} alt="刚拍的照片" style={{ width: "100%", height: "100%", objectFit: "contain" }} />
                    : <video ref={videoRef} autoPlay muted playsInline onLoadedData={() => setReady(true)} style={{ width: "100%", height: "100%", objectFit: "contain" }} />}
                {recording && <div style={{ position: "absolute", top: 8, left: 0, right: 0, textAlign: "center", color: "#ffd60a" }}>实况录制中，拿稳一点</div>}
            </div>
            {error && <div style={{ textAlign: "center", padding: 8 }}>{error}</div>}
            <div style={{ display: "flex", justifyContent: "space-around", alignItems: "center", padding: 18 }}>
                {shot ? <>
                    <button type="button" onClick={() => setShot(null)} style={round}>重拍</button>
                    <button type="button" onClick={() => onSend([shot])} style={{ ...round, background: "#fff", color: "#000" }}>发送</button>
                </> : <>
                    <label style={round}>系统相机
                        <input type="file" accept="image/*" capture="environment" hidden onChange={e => { void fromSystem(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
                    </label>
                    <button type="button" aria-label="拍照" onClick={shoot} disabled={!ready || recording}
                        style={{ width: 70, height: 70, borderRadius: "50%", background: "#fff", border: "4px solid #888", opacity: !ready || recording ? .4 : 1 }} />
                    <button type="button" onClick={() => setFacing(facing === "user" ? "environment" : "user")} disabled={recording} style={round}>翻转</button>
                </>}
            </div>
        </div>,
        document.body,
    );
}
