"use client";
import { useEffect, useState } from "react";
import { deleteItem, forget, isRemembered, listItems, rememberItem, updateItem, type Kind } from "@/lib/keepsake-items";

export function ItemActions({ kind, characterId, id, onChange }: { kind: Kind; characterId: string; id: string; onChange: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const text = listItems(kind, characterId).find(i => i.id === id)?.text ?? "";
  useEffect(() => { void isRemembered(characterId, `${kind}_${id}`).then(setSaved); }, [kind, characterId, id]);
  const run = async (job: () => Promise<unknown>) => {
    try { setError(""); await job(); onChange(); } catch (e) { setError(e instanceof Error ? e.message : "操作失败"); }
  };
  const style = { marginRight: 16, fontSize: 13, opacity: 0.7 };

  if (draft !== null) return (
    <div>
      <textarea rows={5} style={{ width: "100%" }} value={draft} onChange={e => setDraft(e.target.value)} />
      <button type="button" style={style} disabled={!draft.trim()} onClick={() => run(async () => { await updateItem(kind, characterId, id, draft.trim()); setDraft(null); })}>保存</button>
      <button type="button" style={style} onClick={() => setDraft(null)}>取消</button>
    </div>
  );
  return (
    <div>
      {text && kind !== "capsule" && <button type="button" style={style} onClick={() => setDraft(text)}>编辑</button>}
      {text && <button type="button" style={style} onClick={() => run(async () => {
        if (saved) await forget(characterId, `${kind}_${id}`); else await rememberItem(kind, characterId, id);
        setSaved(!saved);
      })}>{saved ? "已记入记忆 · 撤销" : "记入记忆"}</button>}
      <button type="button" style={style} onClick={() => { if (window.confirm("删除后无法恢复，确定？")) void run(() => deleteItem(kind, characterId, id)); }}>删除</button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
