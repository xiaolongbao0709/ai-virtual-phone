// 浏览器请求第三方接口：先直连；被跨域挡住时改走 /api/tool-proxy。
export async function sendRequest(url: string, init: { method?: "GET" | "POST"; headers?: Record<string, string>; body?: unknown; signal?: AbortSignal } = {}): Promise<Response> {
    const { method = "GET", headers, signal } = init;
    const body = init.body === undefined ? undefined : JSON.stringify(init.body);
    try {
        return await fetch(url, { method, headers, body, signal });
    } catch (err) {
        if (signal?.aborted) throw err;
        return fetch("/api/tool-proxy", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url, method, headers, body, timeoutMs: 20_000 }),
            signal,
        });
    }
}
