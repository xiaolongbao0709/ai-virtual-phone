// 通话录音随文字一起发给聊天模型；模型不收音频时自动退回纯文字并提示切换
import type { LlmRequestPayload } from "./llm-provider-adapter";

let pending: { data: string; text: string; expires: number } | null = null;
const NOTE = "（附上这句话的录音。请以听到的语音为准，文字只辅助理解。）";

/** 浏览器录音多为 webm，聊天接口一般只收 wav，这里转成 16kHz 单声道 */
export async function queueCallAudio(blob: Blob, text: string): Promise<void> {
    pending = null;
    try {
        const ctx = new OfflineAudioContext(1, 1, 16000);
        const samples = (await ctx.decodeAudioData(await blob.arrayBuffer())).getChannelData(0);
        const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
        const tag = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
        tag(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); tag(8, "WAVEfmt ");
        view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
        view.setUint32(24, 16000, true); view.setUint32(28, 32000, true);
        view.setUint16(32, 2, true); view.setUint16(34, 16, true);
        tag(36, "data"); view.setUint32(40, samples.length * 2, true);
        samples.forEach((v, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 0x7fff, true));
        const bytes = new Uint8Array(view.buffer);
        let binary = "";
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        pending = { data: btoa(binary), text, expires: Date.now() + 60_000 };
    } catch (e) {
        console.warn("[call-audio] 录音转换失败，只发文字", e);
    }
}

type Part = Record<string, unknown>;
type Message = { role?: string; content?: string | Part[]; parts?: Part[] };

/** 只改包含本次通话文字的那个请求；返回 null 表示与它无关 */
export function attachCallAudio(payload: LlmRequestPayload): LlmRequestPayload | null {
    if (!pending || Date.now() > pending.expires) return null;
    const body = structuredClone(payload.body) as { messages?: Message[]; contents?: Message[] };
    const list = body.contents || body.messages;
    const last = list?.filter(m => m.role === "user").pop();
    if (!last || !JSON.stringify(last).includes(JSON.stringify(pending.text).slice(1, -1))) return null;
    const { data } = pending;
    pending = null;
    if (String(payload.providerKind).includes("anthropic")) {
        window.alert("当前聊天模型接口不能听语音，这次只发了文字。请切换到支持音频输入的模型。");
        return null;
    }
    if (body.contents) {
        last.parts = [...(last.parts || []), { text: NOTE }, { inlineData: { mimeType: "audio/wav", data } }];
    } else {
        const content = typeof last.content === "string" ? [{ type: "text", text: last.content }] : last.content || [];
        last.content = [...content, { type: "text", text: NOTE }, { type: "input_audio", input_audio: { data, format: "wav" } }];
    }
    return { ...payload, body: body as Record<string, unknown> };
}
