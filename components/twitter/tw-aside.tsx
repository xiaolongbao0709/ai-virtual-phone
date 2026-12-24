"use client";

import { loadTrends, suggestAccounts } from "@/lib/twitter-queries";
import { useLive, useTw } from "./tw-ui";
import { PersonLine, SearchBar } from "./tw-pages";

/** 宽屏右侧栏：搜索、热门话题、推荐关注，全部读取本世界的真实互动数据。 */
export function Aside() {
    const { world, viewer, push } = useTw();
    const { data, error, retry } = useLive(async () => {
        const [trends, people] = await Promise.all([loadTrends(world.id, viewer.id), suggestAccounts(world.id, viewer.id)]);
        return { trends: trends.slice(0, 5), people: people.slice(0, 3) };
    }, [world.id, viewer.id]);
    return (
        <aside className="tw-aside" aria-label="热门与推荐">
            <SearchBar onSearch={q => push({ page: "search", q })} />
            {error ? <button type="button" className="tw-hint" onClick={retry}>侧栏没有加载出来，点此重试</button> : !data ? <p className="tw-hint">加载中…</p> : (
                <>
                    <section>
                        <h2 className="tw-section">有什么新鲜事</h2>
                        {data.trends.length ? data.trends.map(t => (
                            <button type="button" className="tw-trend" key={t.tag} onClick={() => push({ page: "search", q: `#${t.tag}` })}>
                                <span><b>#{t.tag}</b><small>{t.posts} 条帖子</small></span>
                            </button>
                        )) : <p className="tw-hint">发帖带上 #话题，这里就会出现热门内容。</p>}
                    </section>
                    {data.people.length > 0 && <section><h2 className="tw-section">推荐关注</h2>{data.people.map(row => <PersonLine key={row.account.id} row={row} />)}</section>}
                </>
            )}
        </aside>
    );
}
