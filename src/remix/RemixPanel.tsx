import {
  useEffect, useId, useRef, useState,
  type KeyboardEvent, type ReactNode,
} from "react";
import { PATH, REMIX_PATHS, type RemixFiles, type RemixPath } from "./model";
import { CARD_TEMPLATES } from "./toys";
import RemixCard from "./RemixCard";
import "./RemixPanel.css";

export type RemixTab = "presets" | "files" | "terminal";
export type RemixPanelProps = {
  open: boolean;
  files: Readonly<RemixFiles>;
  writeFile: (path: RemixPath, value: string) => void;
  canUndo: boolean;
  canReset?: boolean;
  undo: () => void;
  reset: () => void;
  close: () => void;
  share: () => Promise<string> | string;
  onImport: (text: string) => void;
  replay: () => void;
  canReplay: boolean;
  replaying?: boolean;
  applyPreset: (name: string) => void | Promise<void>;
  onPoster: () => void | Promise<void>;
  initialTab?: RemixTab;
  requestedFile?: RemixPath;
  requestId?: number;
  terminal: ReactNode;
};

const tabs = [
  { key: "presets", title: "预设" },
  { key: "files", title: "文件" },
  { key: "terminal", title: "Linux" },
] as const;
const fileInfo: Record<RemixPath, [string, string]> = {
  [PATH.subtitle]: ["首页副标题", "写下想放在 Nova 名字下面的那句话。"],
  [PATH.phase]: ["天空时刻", "可选 auto、twilight、night、midnight 或 dawn。"],
  [PATH.seed]: ["星图种子", "同一个整数会生成相同的星位。"],
  [PATH.stars]: ["自绘星座", "每颗星需要 label、x 和 y。坐标用 0 到 100 表示，左上角是原点。"],
  [PATH.order]: ["项目排序", "main-first 让主项目排在前面，side-first 让副业排在前面。"],
  [PATH.html]: ["卡片 HTML", "下方实时预览草稿。"],
  [PATH.css]: ["卡片 CSS", "样式仅应用在这张卡片里。"],
};
const errorText = (e: unknown) => e instanceof Error ? e.message : "操作没有完成，请重试。";

function FileEditor({ files, path, setPath, writeFile, applyPreset, note }: Pick<RemixPanelProps,"files"|"writeFile"|"applyPreset"> & {
  path: RemixPath; setPath:(p:RemixPath)=>void; note:(text:string)=>void;
}) {
  const [drafts, setDrafts] = useState<Partial<Record<RemixPath,{source:string; text:string}>>>({});
  const [error, setError] = useState("");
  const draft = drafts[path];
  const dirty = draft !== undefined && draft.text !== files[path];
  const hasConflict = dirty && draft.source !== files[path];
  const value = dirty ? draft.text : files[path];
  const card = path === PATH.html || path === PATH.css;
  const label = fileInfo[path][0];
  const previewText = (p:RemixPath) => drafts[p]?.text ?? files[p];
  const submit = () => {
    try {
      writeFile(path, value);
      setDrafts(d => { const next = {...d}; delete next[path]; return next; });
      setError(""); note("已应用到当前页。");
    } catch(e) { setError(errorText(e)); }
  };
  const choose = (p: RemixPath) => { setPath(p); setError(""); };
  return <div className="rx-editor">
    <label className="rx-label" htmlFor="rx-path">打开文件</label>
    <select id="rx-path" value={path} onChange={e => choose(e.target.value as RemixPath)}>
      {REMIX_PATHS.map(p => <option key={p} value={p}>{p} · {fileInfo[p][0]}</option>)}
    </select>
    <div className="rx-editor-title"><label htmlFor="rx-editor">{label}</label>
      <small>{dirty ? "未应用" : "与页面同步"}</small></div>
    <p className="rx-muted">{fileInfo[path][1]}</p>
    <textarea id="rx-editor" rows={card || path === PATH.stars ? 6 : 3} value={value}
      spellCheck={path === PATH.subtitle} autoCapitalize="off" autoComplete="off"
      onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); submit(); } }}
      onChange={e => { const text=e.target.value; setDrafts(d => ({...d,[path]:{source:d[path]?.source ?? files[path],text}})); setError(""); }} />
    {hasConflict && <p className="rx-muted">页面中的文件已更新。应用将采用这里的草稿。</p>}
    {error && <p className="rx-error" role="alert">{error}</p>}
    <div className="rx-edit-actions">
      <button className="rx-solid" disabled={!dirty} onClick={submit}>应用到当前页 <span aria-hidden="true">↵</span></button>
      {dirty && <button className="rx-link" onClick={() => { setDrafts(d => { const n={...d}; delete n[path];return n; });setError(""); }}>放弃草稿</button>}
    </div>
    {card && <div className="rx-card-pane">
      <h3 className="rx-label">卡片模板</h3>
      <div className="rx-chips">{CARD_TEMPLATES.map(t => <button key={t.id} onClick={async () => {
        try { await applyPreset("card:"+t.id); setDrafts(d => {const n={...d}; delete n[PATH.css];delete n[PATH.html];return n;}); setError("");note("模板已应用。"); } catch(e){setError(errorText(e));}
      }}>{t.title}</button>)}</div>
      <h3 className="rx-label">卡片预览</h3>
      <RemixCard html={previewText(PATH.html)} css={previewText(PATH.css)} />
    </div>}
  </div>;
}

export default function RemixPanel(props: RemixPanelProps) {
  const { open, files, close, initialTab = "presets", requestId = 0, requestedFile = PATH.subtitle } = props;
  const [selection,setSelection] = useState({ requested: initialTab, requestId, tab: initialTab });
  const tab = selection.requested === initialTab && selection.requestId === requestId ? selection.tab : initialTab;
  const pick = (t:RemixTab) => { setSelection({requested:initialTab,requestId,tab:t}); setFoot(""); };
  const [fileSelection,setFileSelection] = useState({ requestedFile, requestId, path:requestedFile });
  const path = fileSelection.requestId === requestId && fileSelection.requestedFile === requestedFile ? fileSelection.path : requestedFile;
  const setPath = (p:RemixPath) => setFileSelection({ requestedFile, requestId, path:p });
  const [editorEpoch, clearDrafts] = useState(0);
  const [notice, note] = useState("");
  const [manual, setManual] = useState("");
  const [pasted, setPasted] = useState("");
  const [foot,setFoot] = useState<""|"share"|"import"|"reset">("");
  const lref = useRef<HTMLHeadingElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const copyRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const openEdit = (p:RemixPath) => { setPath(p); pick("files"); };
  const operate = async (fn:()=>void|Promise<void>, ok?:string) => {
    try { await fn(); if(ok) note(ok); } catch(e) { note(errorText(e)); }
  };
  useEffect(() => {
    if (!open) return;
    const from = document.activeElement;
    lref.current?.focus({preventScroll:true});
    return () => {
      const trigger = from instanceof HTMLElement && from !== document.body && from.isConnected
        ? from : document.querySelector<HTMLButtonElement>(".remix-launcher");
      trigger?.focus({preventScroll:true});
    };
  }, [open, requestId]);
  useEffect(() => {
    if (!open) return;
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      // The terminal and native select/editor retain their own Escape semantics.
      if (e.target instanceof Element && e.target.closest("[data-rx-terminal],textarea,select,input,[contenteditable=true]")) return;
      close();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown",escape);
  }, [open, close]);
  useEffect(() => { if (foot === "share" && manual) copyRef.current?.select(); }, [foot, manual]);
  function arrows(e:KeyboardEvent<HTMLDivElement>) {
    const i = tabs.findIndex(t=>t.key===tab);
    const count = tabs.length;
    const target = e.key==="ArrowLeft" ? (i+count-1)%count : e.key==="ArrowRight" ? (i+1)%count : e.key==="Home" ? 0 : e.key==="End" ? count-1 : -1;
    if(target<0)return;
    e.preventDefault();e.stopPropagation();
    pick(tabs[target].key); tabsRef.current?.querySelectorAll<HTMLButtonElement>("[role=tab]")[target]?.focus();
  }
  async function copyShare() {
    try {
      const text = await props.share();
      setFoot(""); setManual("");
      try {
        await navigator.clipboard.writeText(text); note("已复制，可以分享这次改动。");
      } catch {
        setManual(text); setFoot("share"); note("复制下面的内容即可分享。");
      }
    } catch(e) {note(errorText(e));}
  }
  const presets = [
    { kind:"dawn", title:"黎明", msg:"已切换到黎明。", active:files[PATH.phase]==="dawn" },
    { kind:"midnight", title:"午夜", msg:"已切换到午夜。", active:files[PATH.phase]==="midnight" },
    { kind:"constellation", title:"添加星座", msg:"星座已添加。", active:undefined },
    { kind:"swap", title:"对调项目顺序", msg:"项目顺序已更新。", active:undefined },
  ] as const;
  return <aside className="rx-panel" data-tab={tab} hidden={!open} aria-label="页面编辑器"
    onWheel={e=>e.stopPropagation()} onTouchStart={e=>e.stopPropagation()}>
    <header className="rx-head">
      <div><h2 ref={lref} tabIndex={-1}>我的副本</h2>
        <p className="rx-muted">改动只影响你看到的页面。</p></div>
      <button className="rx-dismiss" onClick={close} aria-label="收起页面编辑器" title="收起页面编辑器">×</button>
    </header>
    <div ref={tabsRef} className="rx-tabs" role="tablist" aria-label="视图" onKeyDown={arrows}>
      {tabs.map(t=><button key={t.key} role="tab" id={id+t.key} aria-controls={id+t.key+"pane"}
        aria-selected={tab===t.key} tabIndex={tab===t.key?0:-1} onClick={()=>pick(t.key)}>{t.title}</button>)}
    </div>
    <div className="rx-pane" role="tabpanel" id={id+"presetspane"} aria-labelledby={id+"presets"} hidden={tab!=="presets"}>
      <div className="rx-presets">{presets.map(p=><button key={p.kind} className="rx-preset" aria-pressed={p.active}
        onClick={()=>operate(()=>props.applyPreset(p.kind),p.msg)}>{p.title}</button>)}</div>
      <div className="rx-list">
        <button onClick={()=>openEdit(PATH.subtitle)}>编辑签名文件<span aria-hidden="true">→</span></button>
        <button onClick={()=>openEdit(PATH.html)}>编辑项目卡<span aria-hidden="true">→</span></button>
        <button onClick={()=>operate(props.onPoster,"星图已导出。")}>下载星图 SVG<span aria-hidden="true">↓</span></button>
      </div>
    </div>
    <div className="rx-pane" hidden={tab!=="files"} role="tabpanel" id={id+"filespane"} aria-labelledby={id+"files"}>
      <FileEditor key={editorEpoch} files={files} path={path} setPath={setPath} writeFile={props.writeFile} applyPreset={props.applyPreset} note={note} />
    </div>
    <div data-rx-terminal className="rx-pane rx-terminal-pane" hidden={tab!=="terminal"} role="tabpanel" id={id+"terminalpane"} aria-labelledby={id+"terminal"}>{props.terminal}</div>
    <div className="rx-foot" hidden={tab==="terminal"}>
      {foot==="share" && <label className="rx-popup">分享内容<input ref={copyRef} readOnly value={manual} onFocus={e=>e.currentTarget.select()}/></label>}
      {foot==="import" && <form className="rx-popup" onSubmit={e=>{e.preventDefault();operate(()=>{props.onImport(pasted.trim());clearDrafts(n=>n+1);setPasted("");setFoot("");},"分享版本已打开。");}}>
        <label htmlFor="rx-import">粘贴分享链接或 #remix= 片段</label>
        <div><input id="rx-import" autoFocus value={pasted} onChange={e=>setPasted(e.target.value)}/><button disabled={!pasted.trim()}>打开</button></div>
      </form>}
      {foot==="reset" && <div className="rx-popup">恢复原版会清除这次的修改。<div><button onClick={()=>operate(()=>{props.reset(); clearDrafts(n=>n+1); setFoot("");},"已恢复原版。")}>确认恢复</button><button onClick={()=>setFoot("")}>保留修改</button></div></div>}
      <div className="rx-history">
        <button onClick={()=>operate(props.undo,"已撤销上一步。")} disabled={!props.canUndo || props.replaying}>撤销</button>
        <button onClick={()=>operate(props.replay)} disabled={!props.canReplay && !props.replaying}>{props.replaying?"停止回放":"回放"}</button>
        <button onClick={()=>{setFoot(foot==="reset"?"":"reset"); note("");}} disabled={!(props.canReset ?? props.canUndo)}>恢复原版</button>
      </div>
      <div className="rx-footer-actions"><button className="rx-share" aria-describedby={id+"privacy"} onClick={()=>void copyShare()}>分享这一版</button>
        <button className="rx-import" onClick={()=>{setFoot(foot==="import"?"":"import");note("");}}>导入分享</button></div>
      <p id={id+"privacy"} className="rx-notice">分享链接会包含编辑记录，包括改过的旧文字。</p>
      <p className="rx-notice rx-status" role="status">{notice}</p>
    </div>
  </aside>;
}
