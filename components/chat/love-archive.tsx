"use client";

// 心声面板里的隐藏恋爱档案：按聊天记录统计

import type { ChatMessage } from "@/lib/chat-storage";

const TOPICS = ["牵手", "拥抱", "熬夜", "吃醋", "想你", "约会"];
const day = (time: string | number) => new Date(time).toLocaleDateString("zh-CN");

export function LoveArchive({ messages }: { messages: ChatMessage[] }) {
    const first = messages[0];
    const date = messages.find(m => m.content?.includes("约会"));
    const days = first ? Math.floor((Date.now() - new Date(first.createdAt).getTime()) / 86_400_000) + 1 : 0;
    return (
        <article className="th-love">
            <h3>恋爱档案</h3>
            <dl>
                <dt>第一次聊天</dt><dd>{first ? day(first.createdAt) : "还没有"}</dd>
                <dt>认识天数</dt><dd>{days}</dd>
                <dt>第一次聊到约会</dt><dd>{date ? day(date.createdAt) : "还没有"}</dd>
                {TOPICS.map(word => [
                    <dt key={word}>聊到「{word}」</dt>,
                    <dd key={`${word}-n`}>{messages.filter(m => m.content?.includes(word)).length} 次</dd>,
                ])}
            </dl>
        </article>
    );
}
