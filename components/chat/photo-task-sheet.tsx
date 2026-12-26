"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { loadPhotoTasks, newPhotoTopic, replyInChat, savePhotoTask, today, type PhotoTask } from "@/lib/companion";
import { getChatImageFromIndexedDB, saveChatImageToIndexedDB } from "@/lib/chat-asset-storage";
import { loadChatSessions, pushChatMessage } from "@/lib/chat-storage";
import { describeLive } from "@/lib/live-describe";
import type { PickedPhoto } from "@/lib/chat-image-utils";
import { CameraCapture } from "./camera-capture";
import { LivePhoto } from "./live-photo";

function Entry({ task }: { task: PhotoTask }) {
    const [src, setSrc] = useState("");
    useEffect(() => { if (task.imageRef) void getChatImageFromIndexedDB(task.imageRef).then(v => setSrc(v ?? "")); }, [task.imageRef]);
    return (
        <div style={{ background: "#fff", borderRadius: 14, padding: 12, marginTop: 12 }}>
            <div style={{ opacity: .55, fontSize: 12 }}>{task.date}</div>
            <strong>{task.topic}</strong>
            {src && <div style={{ marginTop: 8 }}><LivePhoto videoRef={task.videoRef}><img src={src} alt={task.topic} style={{ maxWidth: "100%", borderRadius: 8 }} /></LivePhoto></div>}
            {task.comment && <p style={{ marginTop: 8, whiteSpace: "pre-wrap" }}>{task.comment}</p>}
        </div>
    );
}

export function PhotoTaskSheet({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
    const [tasks, setTasks] = useState(() => loadPhotoTasks(sessionId));
    const [camera, setCamera] = useState(false);
    const [busy, setBusy] = useState("");
    const [error, setError] = useState("");
    const current = tasks.find(t => t.date === today());
    const refresh = () => setTasks(loadPhotoTasks(sessionId));

    async function run(label: string, job: () => Promise<void>) {
        setBusy(label);
        setError("");
        try { await job(); } catch (e) { setError(e instanceof Error ? e.message : "出错了"); } finally { setBusy(""); refresh(); }
    }

    const submit = (photo: PickedPhoto) => run("正在交给 TA 看…", async () => {
        if (!current) return;
        const contactId = loadChatSessions().find(s => s.id === sessionId)?.contactId ?? "";
        const imageRef = await saveChatImageToIndexedDB(await (await fetch(photo.image)).blob());
        const videoRef = photo.video ? await saveChatImageToIndexedDB(photo.video).catch(() => undefined) : undefined;
        const desc = photo.video ? await describeLive(contactId, photo.video) : "";
        const task = { ...current, imageRef, videoRef };
        savePhotoTask(sessionId, task);
        pushChatMessage({
            sessionId, role: "user", content: "", mediaType: "image", mediaUrl: photo.image,
            mediaData: { label: videoRef ? "实况照片" : "", ...(videoRef ? { liveVideoRef: videoRef } : {}), ...(desc ? { liveDesc: desc, visionDesc: desc } : {}) },
        });
        refresh();
        const comment = await replyInChat(sessionId, `（系统提示：刚发来的照片是对方完成你出的拍照题目「${task.topic}」。按你的性格点评一下，只说你确实看得到的内容。）`);
        savePhotoTask(sessionId, { ...task, comment });
    });

    if (camera) return <CameraCapture onClose={() => setCamera(false)} onSend={photos => { setCamera(false); void submit(photos[0]); }} />;

    return createPortal(
        <div role="dialog" aria-modal="true" aria-label="拍照任务" style={{ position: "fixed", inset: 0, zIndex: 9000, overflowY: "auto", background: "#f4f1ee", color: "#2b2231", fontSize: 14, padding: "calc(env(safe-area-inset-top, 0px) + 16px) 16px calc(env(safe-area-inset-bottom, 0px) + 24px)" }}>
            <button type="button" onClick={onClose}>‹ 返回</button>
            <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
                {!current && <button type="button" disabled={Boolean(busy)} onClick={() => void run("TA 正在想题目…", async () => { await newPhotoTopic(sessionId); })} style={{ padding: "10px 18px", borderRadius: 99, background: "#c2566b", color: "#fff" }}>领今天的题目</button>}
                {current && <button type="button" disabled={Boolean(busy)} onClick={() => setCamera(true)} style={{ padding: "10px 18px", borderRadius: 99, background: "#c2566b", color: "#fff" }}>{current.imageRef ? "重新拍" : "去拍照"}</button>}
            </div>
            {busy && <p style={{ marginTop: 8 }}>{busy}</p>}
            {error && <p style={{ marginTop: 8, color: "#c0264b" }}>{error}</p>}
            {tasks.map(t => <Entry key={`${t.date}-${t.imageRef}`} task={t} />)}
        </div>,
        document.body,
    );
}
