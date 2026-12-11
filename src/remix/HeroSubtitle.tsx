import { useRef, useState } from "react";
import { PATH } from "./defaults";
import { useRemix } from "./useRemix";

export default function HeroSubtitle() {
  const { open, view, writeFile, replaying } = useRemix();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const cancel = useRef(false);
  if (!open || replaying) return <span data-remix-subtitle>{view.subtitle}</span>;
  if (draft === null) return <button type="button" className="remix-inline-title" data-remix-subtitle
    aria-label="编辑首页副标题" title="编辑副标题" onClick={() => { setDraft(view.subtitle); setError(""); cancel.current = false; }}>
    {view.subtitle}<small aria-hidden="true"> ✎</small>
  </button>;
  const commit = () => {
    if (cancel.current) return;
    try { writeFile(PATH.subtitle, draft); setDraft(null); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  return <span className="remix-title-editor">
    <input autoFocus value={draft} maxLength={160} aria-label="首页副标题" onChange={e=>setDraft(e.target.value)}
      onFocus={e=>e.currentTarget.select()} onBlur={commit} onKeyDown={e=>{
        if(e.nativeEvent.isComposing) return;
        if(e.key==="Enter") { e.preventDefault(); commit(); }
        if(e.key==="Escape") { e.preventDefault(); e.stopPropagation(); cancel.current = true; setDraft(null); setError(""); }
      }}/>
    {error && <small role="alert">{error}</small>}
  </span>;
}
