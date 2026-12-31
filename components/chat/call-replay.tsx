"use client";

import { useEffect, useRef, useState } from "react";
import { loadChatMessages } from "@/lib/chat-storage";
import { loadMediaBlob } from "@/lib/media-cache-storage";
import { playAudioBlobViaMediaElement } from "@/lib/tts-service";

// 没有声音的句子按字数留白：约每秒 4.5 个字，最短 1 秒、最长 15 秒
const silentMs = (text: string) => Math.min(15000, Math.max(1000, Array.from(text.replace(/[\s\p{P}]/gu, "")).length * 220));

/** 展开通话记录后出现的回听列表：点某一句，从那句起连着往下播。有录音的播录音，没有的按字数静音停顿 */
export function CallReplay({ sessionId, messageIds, otherName }: { sessionId: string; messageIds: string[]; otherName: string }) {
    // 展开时直接读库里的消息，拿到通话中后补上的录音引用
    const [clips] = useState(() => {
        const wanted = new Set(messageIds);
        return loadChatMessages(sessionId)
            .filter(m => wanted.has(m.id))
            .map(m => ({
                id: m.id,
                refs: m.callAudio || [],
                who: m.role === "user" ? "我" : m.senderName || otherName,
                text: m.content.replace(/[\[【]旁白[:：][^\]】]*[\]】]/g, "").trim(),
            }))
            .filter(clip => clip.text || clip.refs.length);
    });
    const [playing, setPlaying] = useState(-1);
    const [notice, setNotice] = useState("");
    const run = useRef(0);
    const abort = useRef<(() => void) | null>(null);

    const stop = () => {
        run.current += 1;
        abort.current?.();
        abort.current = null;
        setPlaying(-1);
    };
    // 收起记录或离开聊天室时停止播放
    useEffect(() => () => { run.current += 1; abort.current?.(); }, []);

    const playFrom = async (start: number) => {
        stop();
        setNotice("");
        const mine = run.current;
        for (let i = start; i < clips.length; i++) {
            setPlaying(i);
            let played = false;
            for (const ref of clips[i].refs) {
                try {
                    const media = await loadMediaBlob(ref);
                    if (run.current !== mine) return;
                    if (!media) { setNotice("有一段声音已被清理"); continue; }
                    const player = playAudioBlobViaMediaElement(media.blob);
                    abort.current = player.abort;
                    await player.promise;
                    played = true;
                } catch {
                    if (run.current === mine) setNotice("有一段声音播放失败");
                }
                if (run.current !== mine) return;
            }
            if (!played) {
                await new Promise<void>(done => {
                    const timer = window.setTimeout(done, silentMs(clips[i].text));
                    abort.current = () => { window.clearTimeout(timer); done(); };
                });
                if (run.current !== mine) return;
            }
        }
        setPlaying(-1);
    };

    if (!clips.length) return <div className="chat-sys-msg mx-auto">这通电话没有可回听的内容</div>;

    return (
        <div className="call-replay">
            <button type="button" className="call-replay-main" onClick={() => playing < 0 ? void playFrom(0) : stop()}>
                {playing < 0 ? `▶ 回听整通（${clips.length} 段）` : `■ 停止（${playing + 1}/${clips.length}）`}
            </button>
            {clips.map((clip, i) => (
                <button type="button" key={clip.id} className="call-replay-row" data-playing={playing === i || undefined} onClick={() => void playFrom(i)}>
                    <b>{clip.who}</b><span>{clip.text}</span>
                </button>
            ))}
            {notice && <small>{notice}</small>}
        </div>
    );
}
