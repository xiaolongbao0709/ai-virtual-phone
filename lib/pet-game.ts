// 桌宠养成：饱食和心情随时间下降，互动涨亲密度。全部在本地算，不调用大模型。
import { kvGet, kvSet } from "./kv-db";

export type Pet = { fullness: number; mood: number; xp: number; at: number; day: string; pats: number; games: number };
export type PetSay = "feed" | "full" | "pat" | "patMany" | "tired" | "draw" | "lose" | "win";
export type PetAction = "feed" | "pat" | "rock" | "paper" | "scissors";

const KEY = "pet-game-v1";
const clamp = (n: number) => Math.max(0, Math.min(100, n));
const dayOf = (t: number) => new Date(t).toLocaleDateString("sv-SE");
export const petLevel = (xp: number) => Math.floor(Math.sqrt(xp / 20)) + 1;
export const petTitle = (level: number) => ["初次见面", "有点熟了", "好朋友", "黏人精", "离不开你"][Math.min(4, Math.floor((level - 1) / 2))];

/** 按过去的时间结算下降；每天第一次打开算签到 */
export function settle(pet: Pet, now: number): Pet {
    const hours = Math.max(0, now - pet.at) / 3600_000;
    const next = { ...pet, fullness: clamp(pet.fullness - hours * 4), mood: clamp(pet.mood - hours * 3), at: now };
    return dayOf(now) === pet.day ? next : { ...next, day: dayOf(now), pats: 0, games: 0, xp: next.xp + 10 };
}

const HANDS = ["rock", "scissors", "paper"] as const;
const HAND_NAMES = { rock: "石头", scissors: "剪刀", paper: "布" };

export function act(pet: Pet, action: PetAction, random = Math.random()): { pet: Pet; say: string; kind: PetSay; hand?: string } {
    if (action === "feed") {
        if (pet.fullness > 90) return { pet, say: "吃不下啦……", kind: "full" };
        return { pet: { ...pet, fullness: clamp(pet.fullness + 25), xp: pet.xp + 3 }, say: "好吃！还想要下次。", kind: "feed" };
    }
    if (action === "pat") {
        const counts = pet.pats < 10;
        return { pet: { ...pet, mood: clamp(pet.mood + 8), pats: pet.pats + 1, xp: pet.xp + (counts ? 1 : 0) }, say: counts ? "嘿嘿，再摸一下。" : "头发要被摸乱了。", kind: counts ? "pat" : "patMany" };
    }
    if (pet.fullness < 15) return { pet, say: "饿得没力气玩了。", kind: "tired" };
    const theirs = HANDS[Math.min(2, Math.floor(random * 3))];
    const diff = (HANDS.indexOf(theirs) - HANDS.indexOf(action) + 3) % 3;
    const counts = pet.games < 5;
    const next = { ...pet, mood: clamp(pet.mood + 12), fullness: clamp(pet.fullness - 5), games: pet.games + 1, xp: pet.xp + (counts ? (diff === 1 ? 5 : 2) : 0) };
    return { pet: next, kind: diff === 0 ? "draw" : diff === 1 ? "lose" : "win", hand: HAND_NAMES[theirs], say: `我出${HAND_NAMES[theirs]}！${diff === 0 ? "平手，再来。" : diff === 1 ? "你赢了……" : "我赢啦！"}` };
}

export function loadPet(now = Date.now()): Pet {
    const fresh: Pet = { fullness: 70, mood: 70, xp: 0, at: now, day: "", pats: 0, games: 0 };
    let saved = fresh;
    try { saved = { ...fresh, ...JSON.parse(kvGet(KEY) || "{}") }; } catch { /* 存档坏了就从头开始 */ }
    const pet = settle(saved, now);
    kvSet(KEY, JSON.stringify(pet));
    return pet;
}
export const savePet = (pet: Pet) => kvSet(KEY, JSON.stringify(pet));
