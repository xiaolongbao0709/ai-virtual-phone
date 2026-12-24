"use client";

import { useEffect, useRef, useState } from "react";
import { useMusicPlayerOptional } from "@/lib/music-context";
import { setListening } from "@/lib/listen-together";
import { getMusicControlBridge } from "@/lib/music-control-bridge";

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
    useEffect(() => () => setListening(null), []);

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

    if (!music || !visible || closed) return null;
    const start = () => { localStorage.setItem(key, "1"); setOn(true); };
    const close = () => {
        localStorage.setItem(key, "0");
        setOn(false);
        dismissed = true;
        setClosed(true);
    };

    return (
        <div className="absolute left-2 right-2 z-[40] flex justify-end pointer-events-none" style={{ top: "calc(env(safe-area-inset-top, 0px) + 64px)" }}>
            {!on ? (
                <div className="pointer-events-auto flex items-center rounded-full bg-black/55 text-xs text-white">
                    <button type="button" onClick={start} className="py-2 pl-3 pr-1">♫ 一起听</button>
                    <button type="button" onClick={close} aria-label="关闭一起听" className="py-2 pl-2 pr-3 opacity-70">✕</button>
                </div>
            ) : (
                <div className="pointer-events-auto flex w-full items-center gap-2 rounded-2xl bg-black/70 px-3 py-2 text-xs text-white">
                    {avatar && <img src={avatar} alt={name} className="h-8 w-8 rounded-full object-cover" />}
                    <div className="min-w-0 flex-1">
                        <div className="truncate">{track ? `${track.title} - ${track.artist}` : "去音乐 app 点一首歌吧"}</div>
                        <div className="truncate opacity-70">{notice || current || `和${name}一起听`}</div>
                        <div className="opacity-50">累计一起听 {Math.floor(seconds / 60)} 分钟</div>
                    </div>
                    {track && <>
                        <button type="button" onClick={music.togglePlay} aria-label="播放或暂停">{music.isPlaying ? "❚❚" : "▶"}</button>
                        <button type="button" onClick={music.next}>下一首</button>
                    </>}
                    <button type="button" className={comment ? "" : "opacity-40"} aria-pressed={comment}
                        onClick={() => { localStorage.setItem("listen-comment", comment ? "0" : "1"); setComment(!comment); }}>切歌评论{comment ? "开" : "关"}</button>
                    <button type="button" onClick={close} aria-label="关闭一起听" className="px-1 py-2">✕</button>
                </div>
            )}
        </div>
    );
}
