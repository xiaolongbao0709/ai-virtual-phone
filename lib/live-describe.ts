// 发实况照片时先“看、听”一遍，把动态和声音记成文字，之后任何轮次角色都记得
import { describeMedia } from "./album-describe";
import { resolveCloudSttConfig, transcribeAudioBlob } from "./stt-cloud";

const SILENT = "（仅画面，没听到声音）";

export async function describeLive(characterId: string, video: Blob): Promise<string> {
    let seen = "";
    try {
        seen = await describeMedia(characterId, video, 0.5);
    } catch (error) {
        console.warn("[LivePhoto] 识别画面失败", error);
    }
    if (seen && !seen.endsWith(SILENT)) return seen;
    // 聊天模型听不了声音：退回语音识别，只能拿到人说的话
    const config = resolveCloudSttConfig(characterId);
    if (!config) return seen;
    try {
        const heard = await transcribeAudioBlob(video, config);
        if (heard) return `${seen.replace(SILENT, "")}（声音里有人说：${heard.slice(0, 500)}）`;
    } catch (error) {
        console.warn("[LivePhoto] 语音识别失败", error);
    }
    return seen;
}
