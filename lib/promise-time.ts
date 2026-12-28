// 从一句话里认出带时间的约定，例如“明天早上8点叫我起床”“周六一起看电影”。时间按说这句话的时刻推算。
const NUM = "[0-9一二两三四五六七八九十]{1,3}";
const toNumber = (s: string) => {
    if (/^\d+$/.test(s)) return Number(s);
    const d = "一二三四五六七八九";
    const value = (c: string) => c === "两" ? 2 : d.indexOf(c) + 1;
    const ten = s.indexOf("十");
    return ten < 0 ? value(s) : (ten ? value(s[0]) : 1) * 10 + (s[ten + 1] ? value(s[ten + 1]) : 0);
};
const ACT = /(叫我|喊我|提醒我|叫你|提醒你|一起|陪我|陪你|见面|见吧|打电话|打给|约好|说好|带我|带你)/;

export function parsePromise(content: string, saidAt: number): { text: string; when: number } | null {
    for (const sentence of content.replace(/\[[^\]]*\]|<[^>]*>|https?:\S+/g, " ").split(/[。！？!?~\n]/)) {
        const text = sentence.trim();
        // 否定、回忆过去的不算
        if (text.length > 60 || !ACT.test(text) || /(不用|别|不要|昨天|上次|没有|忘了)/.test(text)) continue;
        const later = text.match(new RegExp(`(半|${NUM})个?(分钟|小时)(?:以?后|之后)`));
        if (later) {
            const amount = later[1] === "半" ? 0.5 : toNumber(later[1]);
            return { text, when: saidAt + amount * (later[2] === "小时" ? 3600_000 : 60_000) };
        }
        const day = text.match(/大后天|后天|明天|明早|明晚|今天|今晚|(下)?(?:周|星期|礼拜)([一二三四五六日天末])/);
        const clock = text.match(new RegExp(`(${NUM})(?:点|:|：)(半|[0-5]\\d)?`));
        if (!day && !/(早上|上午|中午|下午|晚上)/.test(text)) continue;

        const date = new Date(saidAt);
        if (day?.[2]) {
            const target = "日一二三四五六".indexOf(day[2] === "天" ? "日" : day[2] === "末" ? "六" : day[2]);
            let ahead = (target - date.getDay() + 7) % 7;
            if (day[1]) ahead = 7 - ((date.getDay() + 6) % 7) + ((target + 6) % 7);
            date.setDate(date.getDate() + ahead);
        } else if (day) {
            date.setDate(date.getDate() + (day[0] === "大后天" ? 3 : day[0] === "后天" ? 2 : day[0].startsWith("明") ? 1 : 0));
        }
        const night = /晚|下午|傍晚/.test(text);
        let hour = clock ? toNumber(clock[1]) : night ? (/下午/.test(text) ? 15 : 20) : /中午/.test(text) ? 12 : /早|上午/.test(text) ? 9 : 10;
        if (clock && night && hour < 12) hour += 12;
        if (hour > 23) continue;
        date.setHours(hour, clock?.[2] === "半" ? 30 : Number(clock?.[2] ?? 0), 0, 0);
        if (date.getTime() > saidAt) return { text, when: date.getTime() };
    }
    return null;
}
