import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { randomLayout } from "@/data/skyLayout";
import { projects, sideProjects } from "@/data/content";
import { stars as originalStars } from "@/data/stars";
import { clearRemix, createRemix, REMIX_PATHS, decodeRemix, deriveRemix, editRemix, encodeRemix, loadRemix, PATH,
  replayRemix, saveRemix, undoRemix, type RemixPath, type RemixState } from "./model";
import { isPortableRemix } from "./environment";
import { RemixContext, type ProcStar, type Tab } from "./useRemix";
import "./home.css";

const Panel = lazy(() => import("./RemixPanel"));
const Terminal = lazy(() => import("./terminal"));

function initialSession(editable: boolean) {
  if (!editable) return { state: createRemix(), shared: false, message: "" };
  if (location.hash.startsWith("#remix=")) {
    try { return { state: decodeRemix(location.hash), shared: true, message: "正在查看分享的 Remix。你的本地版本保持不变。" }; }
    catch { return { state: createRemix(), shared: false, message: "分享内容未通过检查，已打开原版。" }; }
  }
  let local: RemixState | null = null;
  try { local = loadRemix(window.localStorage); } catch { /* Storage can be unavailable for local files. */ }
  return { state: local ?? createRemix(), shared: false, message: "" };
}
function scrollToPart(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView?.({ behavior: "instant", block: "start" }));
}
const constellation = [
  {label:"Vega", x:26, y:30, color:"cyan"}, {label:"Sheliak", x:33, y:40, color:"yellow"},
  {label:"Sulafat", x:39, y:47, color:"pink"}, {label:"Delta", x:35, y:53, color:"violet"},
  {label:"Zeta", x:29, y:46, color:"cyan"},
];

export default function RemixProvider({ children, editable = false }: {children: ReactNode; editable?: boolean}) {
  const [initial] = useState(() => initialSession(editable));
  const [state, setState] = useState(initial.state);
  const snapshot = useRef(state);
  const [isShared, setIsShared] = useState(initial.shared);
  const shared = useRef(initial.shared);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [tab, setTab] = useState<Tab>("presets");
  const [requestedFile, setRequestedFile] = useState<RemixPath>(PATH.subtitle);
  const [requestId, setRequestId] = useState(0);
  const [activeStar, setStar] = useState<string|null>(null);
  const [processes, setProcesses] = useState<ProcStar[]>([]);
  const [message, setMessage] = useState(initial.message);
  const [step, setStep] = useState<number | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const stopReplay = useCallback(() => { window.clearInterval(timer.current); timer.current = undefined; setStep(null); }, []);
  const clearSharedHash = () => {
    if (location.hash.startsWith("#remix=")) {
      try { history.replaceState(history.state, "", location.pathname + location.search); } catch { /* local file */ }
    }
  };
  // Publish to the ref synchronously so several shell/file operations in one tick compose.
  const publish = useCallback((next: RemixState) => {
    if (next === snapshot.current) return;
    stopReplay(); snapshot.current = next; setState(next);
    if (!shared.current) {
      try { if (!saveRemix(window.localStorage, next)) setMessage("当前浏览器不能保存，仍可导出分享。"); }
      catch { setMessage("当前浏览器不能保存，仍可导出分享。"); }
    } else {
      // Keep the visitor's saved original untouched. Reloading this fork restores
      // the current edits from the URL, even before they copy a new share link.
      try { const url = new URL(location.href); url.hash=encodeRemix(next); history.replaceState(history.state,"",url.href); }
      catch { setMessage("这份分享副本暂时无法写入地址栏，关闭前请导出。"); }
    }
  }, [stopReplay]);
  const edit = useCallback((files: Record<string,string>) => publish(editRemix(snapshot.current, files)), [publish]);
  const writeFile = useCallback((path: RemixPath, text: string) => edit({[path]:text}), [edit]);
  const writeFromShell = useCallback((path: string, text: string) => {
    edit({[path]:text});
    scrollToPart(path === PATH.html || path === PATH.css ? "remix-card" : path === PATH.order ? "projects" : "sky");
  }, [edit]);
  // A terminal may have been opened from the CV section. Take the visitor to
  // the actual sky on the first observed sleep process, not on each poll.
  const processCount = useRef(0);
  const showProcesses = useCallback((items: ProcStar[]) => {
    const first = items.length > 0 && processCount.current === 0;
    processCount.current = items.length;
    setProcesses(items);
    if (first) scrollToPart("sky");
  }, []);
  const undo = useCallback(() => publish(undoRemix(snapshot.current)), [publish]);
  const reset = useCallback(() => {
    stopReplay();
    const clean = createRemix(snapshot.current.seed);
    snapshot.current = clean; setState(clean); setStar(null);
    if (!shared.current) { try { clearRemix(localStorage); } catch { /* private mode */ } }
    clearSharedHash(); shared.current = false; setIsShared(false); setMessage("已回到原版。");
  }, [stopReplay]);
  const openPanel = useCallback((section: Tab = "presets", file: RemixPath = PATH.subtitle) => { setTab(section); setRequestedFile(file); setRequestId(id=>id+1); setMounted(true); setOpen(true); }, []);
  const applyPreset = useCallback((name: string) => {
    switch (name) {
      case "dawn": case "midnight": edit({[PATH.phase]:name}); scrollToPart("sky"); break;
      case "swap": edit({[PATH.order]:snapshot.current.files[PATH.order] === "main-first" ? "side-first" : "main-first"}); scrollToPart("projects"); break;
      case "constellation": edit({[PATH.stars]:JSON.stringify(constellation)}); scrollToPart("sky"); break;
      default: throw new Error("未知预设：" + name);
    }
  }, [edit]);
  const importVersion = useCallback((input: string) => {
    const raw = input.trim();
    const at = raw.indexOf("#remix=");
    if (at < 0) throw new Error("请粘贴带 #remix= 的链接或片段。");
    const next = decodeRemix(raw.slice(at));
    stopReplay(); setStar(null);
    shared.current = true; setIsShared(true); snapshot.current = next; setState(next);
    try { const url = new URL(location.href); url.hash=encodeRemix(next); history.replaceState(history.state,"",url.href); }
    catch { /* Import works even when file:// forbids history replacement. */ }
    setMessage("已载入分享副本，可继续编辑或重新分享。");
    scrollToPart("sky");
  }, [stopReplay]);
  useEffect(() => {
    const changed = () => {
      if (!location.hash.startsWith("#remix=")) return;
      try { importVersion(location.hash); } catch { setMessage("无法读取这个分享版本。"); }
    };
    window.addEventListener("hashchange", changed);
    return () => { window.clearInterval(timer.current); window.removeEventListener("hashchange", changed); };
  }, [importVersion]);
  const share = useCallback(() => {
    const fragment = encodeRemix(snapshot.current);
    if (isPortableRemix() || location.protocol === "file:") return fragment;
    const url = new URL("/remix", location.href); url.hash = fragment;
    return url.toString();
  }, []);
  const replay = useCallback(() => {
    if (timer.current !== undefined) { stopReplay(); return; }
    const count = snapshot.current.events.length;
    if (!count) return;
    setStep(0); scrollToPart("sky");
    let i = 0;
    timer.current = window.setInterval(() => {
      if (++i > count) { stopReplay(); return; }
      setStep(i);
      const change = snapshot.current.events[i - 1]?.changes ?? {};
      scrollToPart((PATH.html in change || PATH.css in change) ? "remix-card" : PATH.order in change ? "projects" : "sky");
    }, 850);
  }, [stopReplay]);
  const display = useMemo(() => step === null ? state : replayRemix(state, Math.min(step,state.events.length)), [state,step]);
  const view = useMemo(() => deriveRemix(display.files), [display]);
  const poster = useCallback(async () => {
    const { downloadPoster } = await import("./toys");
    const v = deriveRemix(snapshot.current.files);
    const names = (v.order === "side-first" ? sideProjects : projects).map(p=>p.name);
    const positions = randomLayout(originalStars,v.seed);
    const mobile = window.matchMedia("(max-width: 640px)").matches;
    const sky = originalStars.map(s=>{const p = positions[s.id]; return {label:s.label, color:s.color, constellation:s.constellation, x:mobile?p.mx:p.x, y:mobile?p.my:p.y};});
    downloadPoster({subtitle:v.subtitle, phase:v.phase, seed:v.seed, stars:[...v.stars,...sky], projects:names});
  }, []);
  const handlePreset = useCallback(async (name:string) => {
    if (!name.startsWith("card:")) return applyPreset(name);
    const { CARD_TEMPLATES } = await import("./toys");
    const card = CARD_TEMPLATES.find(c => c.id === name.slice(5));
    if (!card) throw new Error("未知的卡片模板。");
    edit({[PATH.html]:card.html, [PATH.css]:card.css}); scrollToPart("remix-card");
  }, [applyPreset,edit]);
  const hasEdits = useMemo(() => {
    if (isShared || state.events.length) return true;
    const clean = createRemix(state.seed).files;
    return REMIX_PATHS.some(path => clean[path] !== state.files[path]);
  }, [state, isShared]);
  const close = () => { setOpen(false); stopReplay(); };
  return <RemixContext.Provider value={{view,open,replaying:step!==null,hasEdits,
    editable,activeStar,processes,setStar,launch:openPanel,writeFile}}>
    <div className="remix-shell" data-remixing={open || undefined} data-remix-replay={step !== null || undefined}>
      <div className="remix-home-canvas">{children}</div>
      {message && <div className="remix-notice" role="status">{message}{isShared && state.events.length > 0 && <button type="button" className="remix-replay-link" onClick={replay}>{step === null ? "看改动回放" : "停止回放"}</button>}<button type="button" onClick={()=>setMessage("")} aria-label="关闭提示">×</button></div>}
      {mounted && <Suspense fallback={<div className="remix-notice" role="status">正在打开工作台…</div>}>
        <Panel open={open} files={display.files} writeFile={writeFile} undo={undo} reset={reset} canUndo={!!state.events.length} canReset={hasEdits}
          close={close} share={share} onImport={importVersion} replay={replay} canReplay={!!state.events.length}
          replaying={step!==null} applyPreset={handlePreset}
          onPoster={poster} initialTab={tab} requestedFile={requestedFile} requestId={requestId}
          terminal={<Terminal files={state.files} write={writeFromShell} onProcesses={showProcesses} allowLinux={!isPortableRemix()}/>} />
      </Suspense>}
    </div>
  </RemixContext.Provider>;
}
