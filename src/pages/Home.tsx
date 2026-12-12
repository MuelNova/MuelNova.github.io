import {lazy,memo,useEffect,useLayoutEffect,useRef,useState,type CSSProperties,type ReactNode} from "react";
import { useHomeBoot, type HomeBoot } from "@/homeboot/useHomeBoot";
import { useLocation } from "react-router";
import HomeReader from "@/remix/HomeReader";
import { useRemix } from "@/remix/useRemix";
import Footer from "@/components/Footer";
import Nav from "@/components/Nav";
import {skyStarCounts} from "@/data/skyStars";
import {stars} from "@/data/stars";
import SkyDust from "@/components/SkyDust";
import { chrome } from "@/data/content";
import { useDeckPaging } from "@/hooks/useDeckPaging";
import { useRevealAll } from "@/hooks/useInView";
import { useLiveFeedback } from "@/hooks/useLiveFeedback";
import About from "@/sections/About";
import CliSection from "@/sections/CliSection";
import Contact from "@/sections/Contact";
import Journey from "@/sections/Journey";
import Projects from "@/sections/Projects";
import Publications from "@/sections/Publications";
import Skills from "@/sections/Skills";
import StarField from "@/sections/StarField";
import {hasPaint,type VisiblePaint} from "@/homeboot/useSiteContent";
import {SiteContentProvider} from "@/homeboot/SiteContent";
import {useSiteShell} from "@/homeboot/useSiteShell";
import "./homeDebugger.css";

function EditorUnavailable({ children }: { children: ReactNode }) {
  return <HomeReader>
    {children}
    <div role="alert" className="fixed bottom-4 left-4 z-[80] rounded-lg bg-slate-900 px-4 py-3 text-sm text-white">
      Could not load the page editor. <button type="button" className="underline" onClick={() => window.location.reload()}>Reload to retry</button>
    </div>
  </HomeReader>;
}

const RemixProvider = lazy(() => import("@/remix/RemixProvider").catch(() => ({ default: EditorUnavailable })));
const Navigation=memo(Nav);
const Sky=memo(StarField,({boot:a},{boot:b})=>
  a.page===b.page&&a.committedPage===b.committedPage&&a.consoleOpen===b.consoleOpen&&a.scene===b.scene&&a.take===b.take);
const PageBody=memo(function PageBody({page,paint,debugging}:{page:HomeBoot['page'];paint:VisiblePaint;debugging:boolean}){
  const shown=(stage:string)=>hasPaint(paint,stage);
  const projects=page?.projects.some((_,i)=>shown('project'+i))??!paint;
  const sections=projects||['about','journey','skills','cv','contact'].some(shown);
  if(!sections&&!shown('navigation'))return null;
  return <div className="relative" style={shown('theme')?{background:"var(--bg)"}:undefined}>
    {!debugging&&shown('stars')&&<SkyDust count={skyStarCounts(page?.dust,stars.length).below} seed={page?.skySeed}/>}
    {sections&&<main className="relative z-10">
      {shown('about')&&<About/>}{shown('journey')&&<Journey/>}
      {shown('navigation')&&<Publications/>}
      {projects&&<Projects site={page}/>}
      {shown('skills')&&<Skills/>}{shown('cv')&&<CliSection site={page}/>}
      {shown('contact')&&<Contact/>}
    </main>}
    {shown('navigation')&&<Footer/>}
  </div>
});
const channelList=(hex:string)=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)).join(", ");

// Streaming terminal output updates only the dock. The document and star field
// do not rerender with each shell write.
function ConsoleDock({boot}:{boot:HomeBoot}) {
  const shell=useSiteShell(boot.consoleStarted,boot.acquireDaemon,boot.restart);
  const shellReady=useRef(false);
  useEffect(()=>{
    if(!shellReady.current&&shell.status==='ready'){
      performance.mark?.('zm:shell-ready');
      shellReady.current=true;
    }
  },[shell.status]);
  const [Panel, setPanel] = useState<typeof import("@/homeboot/GdbPanel").default>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  useEffect(() => {
    let mounted = true;
    import("@/homeboot/GdbPanel").then(
      ({default: Component}) => { if (mounted) setPanel(() => Component); },
      () => { if (mounted) setLoadFailed(true); },
    );
    return () => { mounted = false; };
  }, [loadAttempt]);
  function retryPanel() {
    setLoadFailed(false);
    setLoadAttempt(attempt => attempt + 1);
  }
  const panel=useRef<HTMLDivElement>(null);
  const toggle=useRef<HTMLButtonElement>(null);
  const [full,setFull]=useState(false),fullShortcut=useRef<HTMLButtonElement>(null),usedShortcut=useRef(false);
  useLayoutEffect(()=>{
    if(!usedShortcut.current)return;
    if(full)panel.current?.querySelector<HTMLElement>('.gdb-dock')?.focus({preventScroll:true});
    else {usedShortcut.current=false;fullShortcut.current?.focus({preventScroll:true})}
  },[full]);
  useLayoutEffect(()=>{
    if(!boot.consoleOpen)return;
    if(boot.minimized){
      toggle.current?.focus({preventScroll:true});
      return;
    }
    const surface=panel.current?.querySelector<HTMLElement>('input[aria-label="Shell command"]:not(:disabled)')??panel.current?.querySelector<HTMLElement>('.gdb-dock');
    surface?.focus({preventScroll:true});
  },[boot.consoleOpen,boot.minimized,Panel]);
  return (
    <aside className="site-debug-dock" hidden={!boot.consoleOpen} data-console-mode={boot.desk?'gdb':'shell'}
        data-inferior-pid={boot.desk?.inferiorPid??undefined} aria-label="Site console">
        <div className="site-console-controls">
          <button type="button" className="site-debug-toggle site-console-full" aria-label="Open console full screen" ref={fullShortcut}
            onClick={()=>{usedShortcut.current=true;setFull(true)}}>Full screen</button>
          <button ref={toggle} className="site-debug-toggle" type="button"
            aria-label={(boot.minimized?'Expand ':'Minimize ')+(boot.desk?'debugger':'console')}
            aria-expanded={!boot.minimized} aria-controls="site-debug-panel" onClick={()=>boot.setMinimized(v=>!v)}>
            {boot.minimized?'▴ Open console':'▾ Minimize'} <span>zm.md{boot.pid?' · PID '+boot.pid:''} · {boot.desk?.status??'shell'}</span>
          </button>
          {!boot.desk&&<button className="site-console-close" type="button" aria-label="Close console" title="Close console" onClick={boot.closeConsole}>×</button>}
        </div>
        <div id="site-debug-panel" hidden={!boot.consoleOpen||boot.minimized} ref={panel}>
          {Panel
            ? <Panel fullscreen={{active:full,set:setFull}} {...(boot.desk?{desk:boot.desk}:{shell,pageLive:!!boot.pid,previewDebugger:boot.previewDebugger})}/>
            : <p className="px-3 py-2 font-mono text-sm text-white" role="status">{loadFailed
                ? <>Could not load the console. <button type="button" className="underline" onClick={retryPanel}>Retry</button></>
                : "Opening console…"}</p>}
        </div>
    </aside>
  );
}

function HomeContent({boot}: {boot:HomeBoot}) {
  const remix = useRemix();
  const rootRef = useRevealAll<HTMLDivElement>(!boot.consoleOpen && !boot.paint);
  const debugging=boot.consoleOpen;
  useLiveFeedback(rootRef,boot.page,boot.source);
  const launcher=useRef<HTMLButtonElement>(null),wasOpen=useRef(boot.consoleOpen);
  const hoverTimer=useRef<number|undefined>(undefined);
  function cancelPreview(){window.clearTimeout(hoverTimer.current)}
  useEffect(()=>{
    window.addEventListener("pagehide",cancelPreview);
    return ()=>{window.removeEventListener("pagehide",cancelPreview);cancelPreview()};
  },[]);
  useLayoutEffect(()=>{
    if(wasOpen.current&&!boot.consoleOpen)launcher.current?.focus({preventScroll:true});
    wasOpen.current=boot.consoleOpen;
  },[boot.consoleOpen]);
  useDeckPaging(!debugging && !boot.paint && !remix.open && !remix.replaying);
  const page=boot.page,paint=boot.paint??null;
  const shown=(stage:string)=>hasPaint(paint,stage);
  const sky=shown('title')||shown('hero')||shown('stars')||shown('sky');
  const titleVisible=shown('title')&&!boot.scene?.replace,heroVisible=shown('hero'),skyVisible=shown('sky');
  useLayoutEffect(()=>{
    if(!debugging||boot.minimized||!titleVisible)return;
    const root=rootRef.current,sky=root?.querySelector<HTMLElement>('#sky')
    const title=sky?.querySelector<HTMLElement>('.hero-copy h1'),dock=root?.querySelector<HTMLElement>('.site-debug-dock')
    const controls=dock?.querySelector<HTMLElement>('.site-console-controls')
    if(!sky||!title||!dock||!controls)return
    // Use the unanimated title dimensions. A fixed bottom dock gains room
    // as the title scrolls away, including when a wrapped title fills the sky.
    const measure=()=>{
      if(!sky.clientHeight||!title.offsetHeight)return
      const height=document.documentElement.clientHeight||window.innerHeight
      const bottom=sky.getBoundingClientRect().top+title.offsetTop+title.offsetHeight
      const room=Math.max(0,height-Math.max(0,bottom)-controls.offsetHeight)
      dock.toggleAttribute('data-title-tight',room<128)
      if(dock.style.getPropertyValue('--site-title-room')!==room+'px')dock.style.setProperty('--site-title-room',room+'px')
    }
    measure()
    const observer=typeof ResizeObserver==='function'?new ResizeObserver(measure):null
    for(const item of [sky,controls,...Array.from(title.parentElement?.children??[])])observer?.observe(item)
    window.addEventListener('resize',measure)
    window.addEventListener('scroll',measure,{passive:true})
    return ()=>{
      window.removeEventListener('resize',measure);window.removeEventListener('scroll',measure)
      observer?.disconnect();dock.style.removeProperty('--site-title-room');dock.removeAttribute('data-title-tight')
    }
  },[debugging,boot.minimized,titleVisible,heroVisible,skyVisible,rootRef])
  const theme=page&&(shown('theme')||shown('stars'))?{
    ...(shown('theme')?{
      '--bg':page.bg,'--bg-rgb':channelList(page.bg),'--paper':page.bg,'--ink':page.ink,'--t1':page.ink,
      '--accent':page.accent,'--cyan':page.accent,'--cyan-rgb':channelList(page.accent),
      color:page.ink,backgroundColor:page.bg,
    }:{}),
    ...(shown('stars')?{'--yellow':page.tint,'--star-y':page.tint,'--yellow-rgb':channelList(page.tint)}:{}),
  } as CSSProperties:undefined;
  return (
    <SiteContentProvider page={page} paint={paint}><div ref={rootRef} className="relative" data-site-source={boot.source} data-site-pid={boot.pid??undefined} data-debugging={debugging||undefined} data-dock-mini={boot.minimized||undefined}>
      <div data-guest-site data-paint-stages={paint?.stages.join(" ")} style={theme}>
      {(!paint||page)&&<>
        {shown('navigation')&&<><a href="#about" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[90] focus:rounded-lg focus:px-4 focus:py-2"
          style={{ background: "var(--cyan)", color: "#0b0713" }}>{page?.skipToContent??chrome.skipToContent}</a>
          <Navigation/></>}
        {sky&&<Sky boot={boot}/>}
        <PageBody page={page} paint={paint} debugging={debugging}/>
      </>}
      </div>
      {!boot.consoleOpen&&<div className="site-launch-area"><div className="sky-debug-commands">
        <button ref={launcher} type="button" className="sky-lab-link" aria-label="Open Console · zm.md" aria-describedby="console-tip"
          onPointerEnter={event=>{
            if(event.pointerType!=="mouse"||boot.pid)return;
            cancelPreview();
            hoverTimer.current=window.setTimeout(boot.previewConsole,200);
          }}
          onPointerLeave={cancelPreview}
          onFocus={event=>{if(!boot.pid&&event.currentTarget.matches(':focus-visible'))boot.previewConsole()}}
          onClick={()=>{cancelPreview();remix.setStar(null);boot.openConsole()}}>
          <span aria-hidden="true" className="console-symbol">&gt;_</span> Open Console
          {boot.pid&&<span className="site-process-status">Live · PID {boot.pid}</span>}
        </button>
        <span id="console-tip" role="tooltip">{boot.pid?"This page is a running Linux process.":"Run this page in Linux, right in this tab."}</span>
      </div></div>}
      {boot.consoleStarted&&<ConsoleDock boot={boot}/>}
    </div></SiteContentProvider>
  );
}

export default function Home() {
  const boot = useHomeBoot();
  const { pathname, hash } = useLocation();
  const editable = pathname === "/remix" || hash.startsWith("#remix=");
  const Provider = editable ? RemixProvider : HomeReader;
  return <Provider><HomeContent boot={boot} /></Provider>;
}
