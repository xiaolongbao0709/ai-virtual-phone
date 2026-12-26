"use client";

import { useEffect, useRef, useState } from "react";
import { useMusicPlayerOptional } from "@/lib/music-context";
import { setListening } from "@/lib/listen-together";
import { getMusicControlBridge } from "@/lib/music-control-bridge";
import { SleepButtons } from "@/components/music/sleep-buttons";
import { ListenBall } from "./listen-ball";

type Props = {
    characterId: string; name: string; avatar?: string;
    /** 角色最近一次推荐的歌 */
    request?: { id: string; title: string; artist?: string };
    onSongChange: () => void;
};

/** 用户点了关闭：本次打开 Float 期间不再出现，换聊天、换歌也不会冒出来 */
let dismissed = false;
/** 切歌时会短暂停一下，等这么久还没继续播才算真的停了 */
const HIDE_DELAY_MS = 1500;

export function ListenTogetherBar({ characterId, name, avatar, request, onSongChange }: Props) {
    const music = useMusicPlayerOptional();
    const key = `listen-together:${characterId}`;
    const [on, setOn] = useState(() => typeof window !== "undefined" && localStorage.getItem(key) === "1");
    useEffect(() => {
        const turnOn = (e: Event) => {
            if ((e as CustomEvent).detail !== characterId) return;
            dismissed = false;
            setClosed(false);
            setOn(true);
        };
        window.addEventListener("listen-together-on", turnOn);
        return () => window.removeEventListener("listen-together-on", turnOn);
    }, [characterId]);
    const track = music?.currentTrack;
    const time = music?.currentTime ?? 0;

    // 从 LRC 歌词里取最近两句
    const lines = (track?.lyrics || "").split("\n").flatMap(line => {
        const m = line.match(/^\[(\d+):(\d+(?:\.\d+)?)\](.*)$/);
        return m && m[3].trim() && Number(m[1]) * 60 + Number(m[2]) <= time ? [m[3].trim()] : [];
    }).slice(-2);
    const current = lines[lines.length - 1] || "";

    useEffect(() => {
        setListening(on && track && music?.isPlaying ? { characterId, title: track.title, artist: track.artist, lines } : null);
    }, [on, track?.id, music?.isPlaying, current, characterId]);
    useEffect(() => () => setListening(null, false), []);

    // 角色点歌：只处理开启之后新出现的那一条
    const handledRef = useRef(request?.id);
    const [notice, setNotice] = useState("");
    useEffect(() => {
        if (!request || request.id === handledRef.current) return;
        handledRef.current = request.id;
        if (!on) return;
        getMusicControlBridge()?.playByQuery(request.title, request.artist)
            .then(r => setNotice(r.ok ? `${name}点了《${request.title}》` : `没找到《${request.title}》`))
            .catch(() => setNotice("点歌失败"));
    }, [request?.id, on]);

    // 切歌评论：新歌播放满 8 秒后让角色说一句
    const [comment, setComment] = useState(() => typeof window !== "undefined" && localStorage.getItem("listen-comment") === "1");
    const callbackRef = useRef(onSongChange);
    callbackRef.current = onSongChange;
    const songRef = useRef(track?.id);
    useEffect(() => {
        if (!track || track.id === songRef.current || !music?.isPlaying) return;
        const timer = window.setTimeout(() => {
            songRef.current = track.id;
            setNotice("");
            if (on && comment) callbackRef.current();
        }, 8000);
        return () => window.clearTimeout(timer);
    }, [track?.id, music?.isPlaying, on, comment]);

    // 只在音乐播放时显示
    const playing = Boolean(music?.isPlaying);
    const [closed, setClosed] = useState(dismissed);
    const [visible, setVisible] = useState(playing);
    useEffect(() => {
        if (playing) { setVisible(true); return; }
        const timer = window.setTimeout(() => setVisible(false), HIDE_DELAY_MS);
        return () => window.clearTimeout(timer);
    }, [playing]);

    // 一起听时长
    const statKey = `listen-seconds:${characterId}`;
    const [seconds, setSeconds] = useState(() => typeof window === "undefined" ? 0 : Number(localStorage.getItem(statKey)) || 0);
    useEffect(() => {
        if (!on || !music?.isPlaying) return;
        const timer = window.setInterval(() => setSeconds(v => {
            localStorage.setItem(statKey, String(v + 5));
            return v + 5;
        }), 5000);
        return () => window.clearInterval(timer);
    }, [on, music?.isPlaying, statKey]);

    const [open, setOpen] = useState(false);
    const shown = Boolean(music && (visible || open) && !closed);
    // 悬浮球出现时收起全局黑胶浮窗，避免两个叠在一起
    useEffect(() => {
        if (!shown) return;
        const style = document.createElement("style");
        style.textContent = ".music-float{display:none!important}";
        document.head.appendChild(style);
        return () => style.remove();
    }, [shown]);

    if (!music || !shown) return null;
    const start = () => { localStorage.setItem(key, "1"); setOn(true); };
    const close = () => {
        localStorage.setItem(key, "0");
        setOn(false);
        dismissed = true;
        setClosed(true);
    };
    const round: React.CSSProperties = { width: 40, height: 40, borderRadius: "50%", display: "grid", placeItems: "center", fontSize: 14 };

    return (
        <ListenBall name={name} avatar={avatar} cover={track?.coverUrl} spinning={music.isPlaying} notice={on ? notice : ""}
            progress={music.duration > 0 ? Math.min(1, time / music.duration) : 0} open={open} onOpenChange={setOpen}
            mini={<div className="flex items-center gap-2">
                <div className="min-w-0 flex-1 truncate font-semibold">{track ? track.title : "还没点歌"}</div>
                {track && <button type="button" onClick={music.togglePlay} aria-label={music.isPlaying ? "暂停" : "播放"} style={{ ...round, width: 34, height: 34, background: "#f0a6b8", color: "#2b2231" }}>{music.isPlaying ? "❚❚" : "▶\uFE0E"}</button>}
                {track && <button type="button" onClick={music.next} aria-label="下一首" style={{ ...round, width: 34, height: 34 }}>⏭\uFE0E</button>}
            </div>}>
            <div className="truncate text-sm font-semibold">{track ? track.title : "去音乐 app 点一首歌吧"}</div>
            {track && <div className="truncate opacity-70">{track.artist}</div>}
            {!on ? (
                <>
                    <button type="button" onClick={start} className="mt-3 w-full rounded-full py-2 font-semibold" style={{ background: "#f0a6b8", color: "#2b2231" }}>和{name}一起听</button>
                    <button type="button" onClick={close} className="mt-2 w-full py-1 opacity-60">这次不再显示</button>
                </>
            ) : (
                <>
                    <div className="mt-2 truncate" style={{ color: "#f0a6b8" }}>{music.isPlaying ? current || notice || `正在和${name}一起听` : "已暂停"}</div>
                    <div className="my-2 flex items-center justify-center gap-4">
                        <button type="button" onClick={music.prev} aria-label="上一首" style={round}>⏮\uFE0E</button>
                        <button type="button" onClick={music.togglePlay} aria-label={music.isPlaying ? "暂停" : "播放"} style={{ ...round, width: 48, height: 48, background: "#f0a6b8", color: "#2b2231" }}>{music.isPlaying ? "❚❚" : "▶\uFE0E"}</button>
                        <button type="button" onClick={music.next} aria-label="下一首" style={round}>⏭\uFE0E</button>
                    </div>
                    {track && <SleepButtons characterId={characterId} />}
                    <div className="mt-1 flex items-center justify-between">
                        <button type="button" aria-pressed={comment} className={comment ? "" : "opacity-50"}
                            onClick={() => { localStorage.setItem("listen-comment", comment ? "0" : "1"); setComment(!comment); }}>切歌评论{comment ? "开" : "关"}</button>
                        <button type="button" onClick={close} className="opacity-60">结束一起听</button>
                    </div>
                    <div className="mt-2 opacity-50">累计一起听 {Math.floor(seconds / 60)} 分钟</div>
                </>
            )}
        </ListenBall>
    );
}
