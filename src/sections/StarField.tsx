import HeroSubtitle from "@/remix/HeroSubtitle";
import { useRemix } from "@/remix/useRemix";
import { useEffect, useLayoutEffect, useRef, useMemo, useState, type CSSProperties } from "react";
import {hasPaint,useSitePaint} from "@/homeboot/useSiteContent";
import {PresentationScene} from "@/homeboot/PresentationScene";
import {safeProjectUrl} from "@/homeboot/siteFrame";
import type { HomeBoot } from "@/homeboot/useHomeBoot";

import { skyStarCounts } from "@/data/skyStars";
import { trackScrollProgress } from "@/hooks/scrollProgress";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import StarSky from "@/components/StarSky";
import StarNode from "@/components/StarNode";
import WandCursor from "@/components/WandCursor";
import { constellationLines, heroStar, stars as starContent } from "@/data/stars";
import { layoutSky, type SkyFrame } from "@/data/skyLayout";
import { useMotion } from "@/hooks/useMotion";
import { navigation, projects, sideProjects } from "@/data/content";
import "./starField.css";

const destinations: Record<string, string> = {
  identity: "about", research: "publications", ctf: "journey", sidequests: "projects",
};

const LINE_COLORS: Record<string, string> = {
  core: "rgba(var(--pink-rgb),.5)",
  build: "rgba(var(--yellow-rgb),.45)",
  link: "rgba(var(--cyan-rgb),.45)",
};

function useSkyFrame(seed: number, held: boolean, editing: boolean, hasStars: boolean, hasTagline: boolean) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState<SkyFrame>();
  const paint = useSitePaint();
  useLayoutEffect(() => {
    const sky = rootRef.current;
    if (!sky || !hasStars) return;
    const shell = sky.closest("[data-site-source]");
    const nav = sky.parentElement?.querySelector<HTMLElement>(".nav-shell");
    const launcher = shell?.querySelector<HTMLElement>(".site-launch-area button");
    const hint = sky.querySelector<HTMLElement>(".sky-scroll-hint");
    const copy = sky.querySelector<HTMLElement>(".hero-main");

    function measure() {
      if (!sky?.clientWidth || !sky.clientHeight || !copy) return;
      const width = sky.clientWidth, height = sky.clientHeight;
      // Offsets deliberately exclude entrance animations and scroll parallax.
      const children = Array.from(copy.children) as HTMLElement[];
      const first = children[0], last = children.at(-1);
      if (!first || !last) return;
      const heroHeight = last.offsetTop + last.offsetHeight - first.offsetTop;
      const heroWidth = Math.max(...children.map(el => el.offsetWidth));
      const launch = launcher?.offsetHeight ? launcher.getBoundingClientRect() : null;
      const next = {
        width, height, heroHeight, heroWidth,
        launcherTop: launch ? Math.min(height, launch.top - sky.getBoundingClientRect().top) : height - (editing ? 4 : 64),
        launcherWidth: launch?.width ?? 0,
        navBottom: nav?.getBoundingClientRect().bottom ?? (hasPaint(paint, "navigation") ? 76 : 0),
        hintTop: hint?.offsetHeight ? hint.offsetTop : height,
      };
      setFrame(old => old && (Object.keys(next) as (keyof SkyFrame)[]).every(key => next[key] === old[key]) ? old : next);
    }

    measure();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    for (const el of [sky, nav, launcher, hint, ...Array.from(copy?.children ?? [])]) {
      if (el) observer?.observe(el);
    }
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [paint, held, editing, hasStars, hasTagline]);
  const layout = useMemo(() => layoutSky(starContent, seed, frame), [seed, frame]);
  const shift = frame && hasStars ? layout.center - frame.height / 2 : 0;
  return { rootRef, layout, shift };
}

/**
 * 星空首屏：满屏 anime 夜空，星星悬停/聚焦/触摸展开，
 * 滚动时镜头缓缓推进穿越星域。motion=off 时全部静态可点。
 */
export default function StarField({boot}: {boot:HomeBoot}) {
  const held=boot.consoleOpen,paint=useSitePaint();
  const titleReady=hasPaint(paint,"title"),starsReady=hasPaint(paint,"stars"),heroReady=hasPaint(paint,"hero"),skyReady=hasPaint(paint,"sky");
  // Keep a visitor's custom lettering instead of the early countdown hints.
  const customKana=boot.page && boot.page.dust>0 && boot.page.skyKana!==heroStar.kana;
  const scene=starsReady && (!customKana || boot.scene?.replace) ? boot.scene : undefined, ending=scene?.replace;
  const showHero=!ending&&(titleReady||heroReady||skyReady);
  const title=boot.page?.title??heroStar.name;
  const tagline = boot.page?.tagline;
  const hasTagline = !!tagline && tagline !== heroStar.line;
  const gap = title.indexOf(" ");
  const sparkle = boot.page?.tint ?? "#ffe066";
  const { motionOn } = useMotion();
  const narrow = useMediaQuery("(max-width: 640px)");
  const touchOrShort = useMediaQuery("(pointer: coarse), (max-width: 700px), (max-height: 500px)");
  const isMobile = narrow || touchOrShort;
  const { view, open, editable, activeStar: openId, setStar: setOpenId, processes } = useRemix();
  const pageProjects=boot.page?.projects, cards=boot.page?.skyCards, socials=boot.page?.socials;
  const seed=skyReady?(boot.page?.skySeed||view.seed):0;
  const phases=["auto","twilight","night","midnight","dawn"] as const;
  const phase=boot.page?.skyPhase ? phases[boot.page.skyPhase]??"auto" : view.phase;
  const counts=skyStarCounts(starsReady&&!ending?boot.page?.dust:0,skyReady?starContent.length:0);
  const { rootRef, layout, shift } = useSkyFrame(seed, held, open, counts.navigation > 0, hasTagline);
  const coords = layout.points;
  const links = navigation(boot.page?.navLabels).filter(({ id }) => {
    if (id === "projects") return !paint || pageProjects?.some((_, i) => hasPaint(paint, "project" + i));
    return hasPaint(paint, id === "publications" ? "navigation" : id);
  });
  const allStars = useMemo(() => {

    return starContent.map((s,i) => {
      const card=cards?.[i];
      let content=s.content;
      if(card){
        content=content.kind==="text"?{...content,title:card.title,body:card.body,foot:card.foot}:{...content,title:card.title};
      }
      if(socials && content.kind==="links")content={...content,links:hasPaint(paint,"contact")?socials:[]};
      if(pageProjects&&content.kind==='list'&&(s.id==='projects'||s.id==='sidequests')){
        const originals = s.id === "projects" ? projects : sideProjects;
        const offset = s.id === "projects" ? 0 : projects.length;
        content = { ...content, items: pageProjects.slice(offset, offset + originals.length).flatMap((p, i) => {
          if (!hasPaint(paint, "project" + (offset + i))) return [];
          // Use the card copy until the live page changes this project.
          const original = originals[i];
          const desc = p.name === original.name && p.desc === original.desc ? original.skyDesc ?? p.desc : p.desc;
          return [{ name: p.name + (p.stars == null ? "" : " ★" + p.stars), desc, url: safeProjectUrl(p.url) ?? "" }];
        }) };
      }
      return {...s,...coords[s.id],kicker:card?.kicker??s.kicker,label:card?.label??s.label,content};
    });
  }, [coords,pageProjects,cards,socials,paint]);
  const STARS=useMemo(()=>allStars.slice(0,counts.navigation),[allStars,counts.navigation]);
  const [preview, setPreview] = useState<string | null>(null);
  if (preview && (isMobile || !STARS.some(s => s.id === preview))) setPreview(null);
  const activeId = openId ?? preview;
  useEffect(()=>{
    if(openId&&!STARS.some(s=>s.id===openId))setOpenId(null);
  },[openId,STARS,setOpenId]);
  useEffect(() => {
    if (!activeId) return;
    function dismiss(event: MouseEvent) {
      if ((event.target as Element).closest?.("[data-site-star], .star-panel, .star-card-backdrop")) return;
      setPreview(null);
      setOpenId(null);
    }
    document.addEventListener("click", dismiss, true);
    return () => document.removeEventListener("click", dismiss, true);
  }, [activeId, setOpenId]);
  const LINES = useMemo(() => constellationLines(STARS), [STARS]);
  const [processId, setProcessId] = useState<number|null>(null);
  const [visible,setVisible]=useState(true);
  useEffect(()=>{
    const element=rootRef.current;
    if(!element)return;
    let inView=true;
    const sync=()=>setVisible(inView&&!document.hidden);
    const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>{
      const entry=entries.at(-1);
      if(entry){inView=entry.isIntersecting;sync();}
    }):undefined;
    observer?.observe(element);
    document.addEventListener('visibilitychange',sync);
    sync();
    return ()=>{observer?.disconnect();document.removeEventListener('visibilitychange',sync);};
  },[rootRef]);
  const anyOpen = STARS.some(s=>s.id===activeId);
  // 展开某颗星时，它所在的整个星座亮起来，其余连线退到幕后
  const activeGroup = STARS.find((s) => s.id === activeId)?.constellation ?? null;

  useEffect(() => {
    const sky = rootRef.current;
    if (!motionOn || !sky) return;
    // These variables survive staged paints and a console opening in mid-scroll.
    const stop = trackScrollProgress(sky, "hero", progress => {
      sky.style.setProperty("--sky-star-y", `${-14 * progress}%`);
      sky.style.setProperty("--sky-star-scale", String(1 + 0.12 * progress));
      sky.style.setProperty("--sky-layer-y", `${6 * progress}%`);
      sky.style.setProperty("--sky-title-y", `${-30 * Math.min(1, progress / 0.4)}%`);
    });
    return () => {
      stop();
      for (const name of ["--sky-star-y", "--sky-star-scale", "--sky-layer-y", "--sky-title-y"])
        sky.style.removeProperty(name);
    };
  }, [motionOn, rootRef]);

  return (
    <div ref={rootRef} id="sky" {...scene?.rootProps} data-star-count={starsReady?counts.total:undefined} data-held={held||undefined} data-static-sky={held||ending||undefined} data-sky-paused={!visible||undefined} className="relative min-h-[100svh] overflow-hidden" aria-label="Sky navigation">
      {scene&&<style>{boot.sceneCss}</style>}
      {starsReady&&<div className="sky-layer absolute inset-0">
        <StarSky phase={phase} seed={seed} count={counts.distant} tint={boot.page?.tint} quiet={held||!skyReady} bare={!skyReady} visible={visible} />
        <PresentationScene key={boot.take} scene={scene} committed={boot.committedPage?.extension}/>
      </div>}

      {showHero&&<div
        className="hero-copy hero-main pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center text-center"
        style={{
          "--hero-center": `calc(50% + ${shift}px)`,
          paddingTop: Math.max(0, shift * 2), paddingBottom: Math.max(0, -shift * 2),
          scale: counts.navigation ? layout.scale : 1,
        } as CSSProperties}
      >
        {skyReady&&<p {...scene?.labelProps} className="hero-kana" aria-live="polite" aria-atomic="true">
          {scene?.label ? <span key={boot.take}>{scene.label}</span> : boot.page?.skyKana??heroStar.kana}
        </p>}
        {titleReady&&<h1 aria-label={title} className="hero-wordmark">
          {gap<0 ? title : title.slice(0,gap)}
          {gap>=0 && <>{" "}{counts.total>0&&<span aria-hidden="true" className="sparkle hero-wordmark-star" style={{ background: sparkle }} />}
          <em>{title.slice(gap+1)}</em></>}
        </h1>}
        {heroReady&&<><p className={"remix-subtitle" + (open ? " remix-editable" : "")}>
          {boot.page&&(held||!editable)?<span data-remix-subtitle>{boot.page.subtitle}</span>:<HeroSubtitle />}
        </p>
        {hasTagline && <p className="hero-tagline">{tagline}</p>}</>}
      </div>}

      {/* 星座连线：按组着色；有星展开时，同组连线亮起（移动端星星收拢，连线隐藏） */}
      {skyReady&&<><svg className="star-layer absolute inset-0 hidden h-full w-full sm:block" style={{ zIndex: 5 }} aria-hidden="true">
        {LINES.map((l) => {
          const lit = anyOpen && l.group === activeGroup;
          return (
            <line
              key={l.key}
              x1={`${l.x1}%`} y1={`${l.y1}%`} x2={`${l.x2}%`} y2={`${l.y2}%`}
              stroke={LINE_COLORS[l.group] ?? "rgba(244,239,255,.45)"}
              strokeWidth={lit ? 1.4 : 1}
              strokeDasharray="3 6"
              className="constellation-line"
              style={{
                opacity: !held && anyOpen ? (lit ? 1 : 0.25) : 0.85,
                transition: "opacity .35s ease, stroke-width .35s ease",
              }}
            />
          );
        })}
      </svg>

      {/* 星星层（气泡卡需盖过中央标题层） */}
      <div className="star-layer sky-nodes absolute inset-0" data-compact={!layout.drift || undefined} style={{
        "--target-width": `${layout.buttonWidth}px`, "--target-height": `${layout.buttonHeight}px`,
        zIndex: 30,
      } as CSSProperties}>
        {STARS.map((s,i) => (
          <StarNode
            key={s.id}
            isMobile={isMobile} star={s} note={s.content.kind==="text"?undefined:cards?.[i]}
            link={links.find(item => item.id === (destinations[s.id] ?? s.id))}
            active={activeId === s.id}
            pinned={openId === s.id}
            onPreview={show => {
              if (!openId && !isMobile) setPreview(current => show ? s.id : current === s.id ? null : current);
            }}
            onToggle={() => { setPreview(null); setOpenId(openId === s.id ? null : s.id); }}
            onClose={() => { setPreview(null); setOpenId(null); }}
          />
        ))}
      </div>

      {!paint && counts.total>0 && view.stars.length > 0 && <div className="remix-constellation" aria-label="Visitor constellation">
        <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none"><polyline points={view.stars.map(s=>s.x+","+s.y).join(" ")} /></svg>
        {view.stars.map((s,i)=><span key={i} className="remix-guest-star" style={{left:s.x+"%",top:s.y+"%",color:"var(--"+(s.color ?? "cyan")+")"}}>
          <b aria-hidden="true">✦</b><small>{s.label}</small></span>)}
      </div>}
      {!paint && counts.total>0 && processes.length > 0 && <div className="remix-constellation remix-processes" aria-label="Guest Linux processes">
        {processes.map(({pid,name})=><button type="button" key={pid} className="remix-guest-star remix-process-star"
          aria-expanded={processId === pid} aria-label={name+", Linux process "+pid} onClick={()=>setProcessId(processId === pid ? null : pid)}
          style={{left:(12+pid*17%73)+"%",top:(18+pid*13%59)+"%",color:"var(--yellow)"}}>
          <b aria-hidden="true">✧</b><small>{name} · {pid}</small>
          {processId === pid && <small className="remix-process-detail">/proc/{pid}/comm → {name}</small>}
        </button>)}
      </div>}
      {/* 底部提示 */}
      {!ending&&counts.total>0&&<div className="sky-scroll-hint hero-copy pointer-events-none absolute bottom-7 left-1/2 z-20 -translate-x-1/2 text-center"
        style={{visibility: layout.showHint ? "visible" : "hidden"}}>
        <p>{boot.page?.skyHint??heroStar.hint}</p>
        <span aria-hidden="true" className="sparkle anim-twinkle mx-auto mt-2 block h-3 w-3" style={{ background: "var(--pink)" }} />
      </div>}

      {/* 魔法棒光标（仅鼠标 + 动效开时挂载，纯装饰） */}
      {!held && visible && counts.total>0 && <WandCursor />}</>}
    </div>
  );
}
