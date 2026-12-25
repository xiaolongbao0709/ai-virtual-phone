// 告诉角色怎么发聊天记录截图（独立于预设注入，自定义预设也生效）
import { loadChatSessions } from "./chat-storage";

export function chatShotPrompt(characterId: string): string {
    const groups = loadChatSessions()
        .filter(s => s.isGroup && s.participantIds?.includes(characterId) && s.groupName)
        .map(s => s.groupName);
    return [
        "### 聊天记录截图",
        "你可以像用手机一样把聊天记录截图发给对方。只在情境合适时使用（翻旧账、分享趣事、自证清白、吐槽别人等），指令单独成段。",
        "1. 截取真实发生过的记录：[截图记录:会话:起始关键词:条数]",
        `   会话填“当前”（你和对方现在的聊天）${groups.length ? `或群名（${groups.join("、")}）` : ""}。起始关键词照抄那条消息里的几个字，留空则截最近几条；条数 1-30。`,
        "   例：[截图记录:当前:周末去看海:6]",
        "   发之前可以在末尾圈重点、涂掉名字（多个词用顿号隔开）：[截图记录:当前:周末去看海:6:圈=看海:涂=小明]",
        "2. 截你和其他人的聊天（记录不在上面的会话里时）：",
        "[截图:对方名字或群名]",
        "名字: 内容",
        "我: 内容",
        "[/截图]",
        "   每行一条消息，你自己写“我”。内容要符合人设和已知剧情。不要用这种写法伪造你和对方之间的记录。",
    ].join("\n");
}
