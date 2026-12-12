import { memo, useEffect, useMemo, useState, type CSSProperties } from "react";
import { useMotion } from "@/hooks/useMotion";
import { mulberry32 } from "@/data/skyLayout";

/**
 * StarSky —— anime 风夜空场景（纯 CSS，装饰层，aria-hidden）。
 * 四时天幕（黄昏/夜晚/深夜/黎明，按访客本地时间交叉淡化）
 * + 程序化星尘（每颗星独立的明灭深度）+ 流星 + 云。
 */

/* ---------- 四时天幕：同一套夜色的四种时刻 ---------- */
type PhaseKey = "twilight" | "night" | "midnight" | "dawn";

const SKY: Record<
  PhaseKey,
  { sky: string; horizon: string; aurora: number; starDim: number }
> = {
  // 黄昏（白天到访也落在这里：一天里最暖和迎客的时刻）
  twilight: {
    sky: "linear-gradient(180deg, #1a0b2e 0%, #34125e 24%, #5c2075 44%, #9c3f86 60%, #d06a8e 74%, #1a0b2e 100%)",
    horizon: "radial-gradient(ellipse, rgba(255,150,150,.42), rgba(255,110,160,.14) 45%, transparent 70%)",
    aurora: 0.45,
    starDim: 0.75,
  },
  // 夜晚（标准配色）
  night: {
    sky: "linear-gradient(180deg, #1a0b2e 0%, #2b1055 26%, #4a1a6b 46%, #7b2d8b 60%, #b84a8a 72%, #1a0b2e 100%)",
    horizon: "radial-gradient(ellipse, rgba(255,140,180,.4), rgba(255,110,199,.12) 45%, transparent 70%)",
    aurora: 0.7,
    starDim: 0.9,
  },
  // 深夜（更静更蓝，星子最亮）
  midnight: {
    sky: "linear-gradient(180deg, #0a0514 0%, #160a2c 26%, #241047 46%, #3d1c68 60%, #5c2a7d 72%, #0a0514 100%)",
    horizon: "radial-gradient(ellipse, rgba(200,120,220,.3), rgba(164,135,255,.1) 45%, transparent 70%)",
    aurora: 0.85,
    starDim: 1,
  },
  // 黎明前（东方泛起一点青白，星子渐稀）
  dawn: {
    sky: "linear-gradient(180deg, #12081f 0%, #1d0f38 26%, #2e1a55 46%, #4a2a72 60%, #6b4a8e 72%, #12081f 100%)",
    horizon: "radial-gradient(ellipse, rgba(94,231,255,.28), rgba(164,135,255,.1) 45%, transparent 70%)",
    aurora: 0.5,
    starDim: 0.55,
  },
};

function currentPhase(): PhaseKey {
  const h = new Date().getHours();
  if (h < 4) return "midnight";
  if (h < 6) return "dawn";
  if (h < 20) return "twilight";
  return "night";
}

function PhaseBackground({ phase, animate }: { phase: PhaseKey; animate: boolean }) {
  // 新天空铺满底层，只淡出原有的那一层，避免过渡中途露出底色。
  const [layers, setLayers] = useState([phase]);
  if (layers[0] !== phase || (!animate && layers.length > 1)) {
    setLayers(animate ? [phase, layers[0]] : [phase]);
  }

  useEffect(() => {
    if (layers.length === 1) return;
    // Guest styles can suppress the 2.8s transition and its end event.
    const timeout = window.setTimeout(() => setLayers([phase]), 3000);
    return () => window.clearTimeout(timeout);
  }, [layers, phase]);

  return layers.map((p) => (
    <div
      key={p}
      className="sky-phase absolute inset-0"
      style={{ background: SKY[p].sky, opacity: p === phase ? 1 : 0 }}
      onTransitionEnd={p === phase ? undefined : () => setLayers([phase])}
    >
      <div
        className="absolute left-1/2 top-[58%] h-[60vmin] w-[90vmin] -translate-x-1/2 rounded-full"
        style={{ background: SKY[p].horizon }}
      />
    </div>
  ));
}

/* ---------- 程序化星尘：当场取随机种子，每次到访/刷新换一片星野 ---------- */
const DUST_TINTS = ["#ffffff", "#ffffff", "#ffffff", "#ffffff", "#ffffff", "#ffffff", "#ffd7f0", "#d0f4ff", "#ffe8a8"];
const DUST_SIZES = [1.25, 1.5, 1.75, 2, 2.4, 3];

function makeDust(seed: number, count: number) {
  const rng = mulberry32(seed ^ 0xb52eca);
  return Array.from({ length: count }, (_, i) => {
    const size = DUST_SIZES[Math.floor(rng() * DUST_SIZES.length)];
    return {
      id: i,
      x: rng() * 100,
      y: rng() * 100,
      size,
      tint: DUST_TINTS[Math.floor(rng() * DUST_TINTS.length)],
      oMin: 0.22 + rng() * 0.25,
      oMax: 0.57 + rng() * 0.4,
      dur: 2.4 + rng() * 5.2,
      delay: -rng() * 9,
      glow: size >= 2.25 || rng() > 0.85,
    };
  });
}

export default memo(function StarSky({ phase: override, seed, count, tint, quiet=false,visible=true,bare=false }: { phase: PhaseKey | "auto"; seed: number; count:number; tint?:string;quiet?:boolean;visible?:boolean;bare?:boolean }) {
  const dust = useMemo(() => makeDust(seed, count), [seed, count]);
  const { motionOn } = useMotion();
  const [clockPhase, setPhase] = useState<PhaseKey>(currentPhase);
  const phase = override === "auto" ? clockPhase : override;

  // 每隔几分钟看一眼时间，跨时刻时天幕慢慢淡化过去
  useEffect(() => {
    if(override!=="auto"||quiet||!visible)return;
    const t = window.setInterval(() => setPhase(currentPhase()), 5 * 60 * 1000);
    return () => window.clearInterval(t);
  }, [override,quiet,visible]);

  const now = SKY[phase];
  const animate = motionOn && visible;
  if(quiet)return <div aria-hidden="true" data-sky-phase={bare?undefined:phase} className="pointer-events-none absolute inset-0" style={bare?undefined:{background:now.sky}}>
    {dust.map(d=><span key={d.id} data-sky-dust="" className="star-dust" style={{left:d.x+'%',top:d.y+'%',width:d.size,height:d.size,background:tint??d.tint,opacity:(d.oMax+d.oMin)/2}}/>)}
  </div>;

  return (
    <div aria-hidden="true" data-sky-phase={phase} className="pointer-events-none absolute inset-0 overflow-hidden">
      <PhaseBackground phase={phase} animate={animate} />

      {/* 极光色带（斜跨天际的柔光，各时刻浓度不同） */}
      <div
        className={`anim-glow absolute -left-[10%] top-[8%] h-[40%] w-[130%]${animate ? " sky-phase" : ""}`}
        style={{
          background:
            "linear-gradient(100deg, transparent 20%, rgba(var(--cyan-rgb),.14) 42%, rgba(var(--violet-rgb),.18) 55%, rgba(var(--pink-rgb),.14) 68%, transparent 85%)",
          filter: "blur(40px)",
          animationDelay: "-4s",
          opacity: now.aurora,
        }}
      />

      {/* 星尘野：120 颗远星，各自的明灭周期与深度（时辰越晚越亮） */}
      <div className={`absolute inset-0${animate ? " sky-phase" : ""}`} style={{ opacity: now.starDim }}>
        {dust.map((d) => (
          <span
            key={d.id}
            data-sky-dust="" className="star-dust"
            style={
              {
                left: `${d.x}%`,
                top: `${d.y}%`,
                width: d.size,
                height: d.size,
                background: tint ?? d.tint,
                boxShadow: d.glow ? `0 0 6px 1px ${tint ?? d.tint}59` : undefined,
                "--o-min": d.oMin,
                "--o-max": d.oMax,
                animation: motionOn && d.id < 24 ? `star-twinkle ${d.dur}s ease-in-out ${d.delay}s infinite` : "none",
                opacity: motionOn && d.id < 24 ? undefined : (d.oMin + d.oMax) / 2,
              } as CSSProperties
            }
          />
        ))}
      </div>

      {/* 流星：两条不同的轨道与班次， motion=off 时整颗消失 */}
      {count > 0 && <>
        <div className="shooting-star shooting-star-a" style={{ top: "14%" }} />
        <div className="shooting-star shooting-star-b" style={{ top: "30%" }} />
      </>}

      {/* 云朵（底部两层，缓慢漂移） */}
      <div
        className="anim-cloud absolute bottom-[6%] left-[-10%] h-24 w-[55%] rounded-full opacity-40"
        style={{ background: "radial-gradient(ellipse, rgba(255,190,225,.5), transparent 70%)", filter: "blur(18px)" }}
      />
      <div
        className="anim-cloud absolute bottom-[14%] right-[-12%] h-28 w-[48%] rounded-full opacity-30"
        style={{ background: "radial-gradient(ellipse, rgba(180,200,255,.5), transparent 70%)", filter: "blur(22px)", animationDelay: "-9s" }}
      />
      {/* 底部压暗 + 收尾到实底，让星空干净地「落」到传统区 */}
      <div className="absolute inset-x-0 bottom-0 h-1/3" style={{ background: "linear-gradient(transparent, rgba(var(--bg-rgb),.55))" }} />
      <div className="absolute inset-x-0 bottom-0 h-24" style={{ background: "linear-gradient(transparent, var(--bg))" }} />
    </div>
  );
})
