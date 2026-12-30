"use client";

import { useEffect, useRef, useState } from "react";
import { loadChatMessages } from "@/lib/chat-storage";
import { loadMediaBlob } from "@/lib/media-cache-storage";
import { playAudioBlobViaMediaElement } from "@/lib/tts-service";

/** 展开通话记录后出现的回听列表：点某一句，从那句起连着往下播 */
export function CallReplay({ sessionId, messageIds, otherName }: { sessionId: string; messageIds: string[]; otherName: string }) {
    // 展开时直接读库里的消息，拿到通话中后补上的录音引用
    const [clips] = useState(() => {
        const wanted = new Set(messageIds);
        return loadChatMessages(sessionId)
            .filter(m => wanted.has(m.id))
            .flatMap(m => (m.callAudio || []).map(ref => ({
                ref,
                who: m.role === "user" ? "我" : m.senderName || otherName,
                text: m.content.replace(/[\[【]旁白[:：][^\]】]*[\]】]/g, "").trim(),
            })));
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
            try {
                const media = await loadMediaBlob(clips[i].ref);
                if (run.current !== mine) return;
                if (!media) { setNotice("有一段声音已被清理"); continue; }
                const player = playAudioBlobViaMediaElement(media.blob);
                abort.current = player.abort;
                await player.promise;
            } catch {
                if (run.current === mine) setNotice("有一段声音播放失败");
            }
            if (run.current !== mine) return;
        }
        setPlaying(-1);
    };

    if (!clips.length) return <div className="chat-sys-msg mx-auto">这通电话没有保存到声音</div>;

    return (
        <div className="call-replay">
            <button type="button" className="call-replay-main" onClick={() => playing < 0 ? void playFrom(0) : stop()}>
                {playing < 0 ? `▶ 回听整通（${clips.length} 段）` : `■ 停止（${playing + 1}/${clips.length}）`}
            </button>
            {clips.map((clip, i) => (
                <button type="button" key={clip.ref} className="call-replay-row" data-playing={playing === i || undefined} onClick={() => void playFrom(i)}>
                    <b>{clip.who}</b><span>{clip.text}</span>
                </button>
            ))}
            {notice && <small>{notice}</small>}
        </div>
    );
}
