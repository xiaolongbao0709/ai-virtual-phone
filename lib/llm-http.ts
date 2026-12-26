// lib/llm-http.ts
// LLM 请求的统一 fetch 出口。所有走 buildProviderRequest 的调用点统一经它发请求：
//  - 普通 provider：浏览器直连（现状不变）；
//  - serverProxy 标记（OpenCode 网关）：改发本站 /api/llm-proxy，由服务端转发，
//    绕过 opencode.ai 未开放浏览器 CORS 的问题。

import type { LlmRequestPayload } from "./llm-provider-adapter";
import { attachCallAudio } from "./call-audio";

export type FetchLlmPayloadOptions = {
    signal?: AbortSignal;
};

export async function fetchLlmPayload(
    payload: LlmRequestPayload,
    options: FetchLlmPayloadOptions = {},
): Promise<Response> {
    const withAudio = typeof window === "undefined" ? null : attachCallAudio(payload);
    if (!withAudio) return sendPayload(payload, options);
    const response = await sendPayload(withAudio, options);
    if (![400, 404, 415, 422].includes(response.status)) return response;
    const fallback = await sendPayload(payload, options);
    // 纯文字能成功，才说明问题出在音频上
    if (fallback.ok) window.alert("当前聊天模型不能听语音，这次已改发文字。请切换到支持音频输入的模型。");
    return fallback;
}

function sendPayload(
    payload: LlmRequestPayload,
    options: FetchLlmPayloadOptions = {},
): Promise<Response> {
    const bodyText = JSON.stringify(payload.body);
    if (payload.serverProxy) {
        return fetch("/api/llm-proxy", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                url: payload.url,
                headers: payload.headers,
                body: bodyText,
            }),
            signal: options.signal,
        });
    }
    return fetch(payload.url, {
        method: "POST",
        headers: payload.headers,
        body: bodyText,
        signal: options.signal,
    });
}
