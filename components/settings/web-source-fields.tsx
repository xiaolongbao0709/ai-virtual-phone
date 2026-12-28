"use client";
// 工具箱里“搜索”和“查看网页”的接口设置
import { useState } from "react";
import { Input, Select } from "@/components/ui/form";
import {
    loadWebSource, readWebPage, saveWebSource, searchWeb, READER_PROVIDERS, SEARCH_PROVIDERS,
    type KeyName, type ReaderProvider, type SearchProvider, type WebSource,
} from "@/lib/web-sources";

export function WebSourceFields({ kind, legacyKey }: { kind: "search" | "reader"; legacyKey?: string }) {
    const [source, setSource] = useState<WebSource>(() => {
        const saved = loadWebSource();
        // 以前填在工具里的 Tavily key 带过来
        if (legacyKey && saved.keys.tavily === undefined) {
            saved.keys = { ...saved.keys, tavily: legacyKey };
            saveWebSource(saved);
        }
        return saved;
    });
    const [result, setResult] = useState("");
    const save = (patch: Partial<WebSource>) => { const next = { ...source, ...patch }; setSource(next); saveWebSource(next); setResult(""); };
    const providers = kind === "search" ? SEARCH_PROVIDERS : READER_PROVIDERS;
    const keyed = providers.filter(p => p.needsKey || p.id === "jina");

    return (
        <>
            <label className="menu-desc flex flex-col gap-1">
                优先使用的接口
                <Select value={kind === "search" ? source.search : source.reader}
                    onChange={e => save(kind === "search" ? { search: e.target.value as SearchProvider } : { reader: e.target.value as ReaderProvider })}>
                    {providers.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </Select>
            </label>
            <span className="menu-desc">优先接口失败时自动换下一个。同一家的 key 搜索和查看网页共用。</span>
            {keyed.map(p => (
                <label key={p.id} className="menu-desc flex flex-col gap-1">
                    {p.name.replace(/（.*/, "")} key
                    <Input type="password" autoComplete="off" value={source.keys[p.id as KeyName] || ""} placeholder="不用可以留空"
                        onChange={e => save({ keys: { ...source.keys, [p.id]: e.target.value } })} />
                </label>
            ))}
            {kind === "search" && (
                <label className="menu-desc flex flex-col gap-1">
                    SearXNG 地址
                    <Input autoCapitalize="off" spellCheck={false} value={source.searxngUrl} placeholder="https://你的实例（需开启 JSON 输出）"
                        onChange={e => save({ searxngUrl: e.target.value })} />
                </label>
            )}
            <button type="button" className="ui-btn ui-btn-outline" onClick={async () => {
                setResult("测试中…");
                try {
                    if (kind === "search") {
                        const found = await searchWeb("今天的新闻", source);
                        setResult(`搜到 ${found.hits.length} 条（来自 ${found.source}）`);
                    } else {
                        const page = await readWebPage("https://example.com", source);
                        setResult(`读取成功（来自 ${page.source}）`);
                    }
                } catch (err) { setResult(err instanceof Error ? err.message : "测试失败"); }
            }}>测试</button>
            {result && <span className="menu-desc" role="status">{result}</span>}
        </>
    );
}
