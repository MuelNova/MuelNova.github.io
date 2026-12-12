import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import { trackScrollProgress } from "@/hooks/scrollProgress";
import { freshSeed, mulberry32 } from "@/data/skyLayout";
import { useMotion } from "@/hooks/useMotion";
import "./skyDust.css";

/**
 * SkyDust —— 下半页的全局星野：同一片天往深处走。
 * 两层星尘（远层小星、近层大星）以不同速率视差后退，营造「下潜」感；
 * 星尘配方与首屏一致（每颗独立明灭深度/周期），另加两点极光与一颗流星。
 * 纯装饰：aria-hidden + pointer-events-none；motion=off 时静态星野、无视差。
 */

const TINTS = ["#ffffff", "#ffffff", "#ffffff", "#ffffff", "#ffd7f0", "#d0f4ff", "#ffe8a8"];

function makeDust(seed: number, n: number, sizes: number[]) {
  const rng = mulberry32(seed);
  return Array.from({ length: n }, (_, i) => ({
    id: i,
    x: rng() * 100,
    y: rng() * 100,
    size: sizes[Math.floor(rng() * sizes.length)],
    tint: TINTS[Math.floor(rng() * TINTS.length)],
    oMin: 0.05 + rng() * 0.21,
    oMax: 0.13 + rng() * 0.7,
    dur: 2.4 + rng() * 5.2,
    delay: -rng() * 9,
    glow: rng() > 0.85,
  }));
}

const fallbackSeed=freshSeed();

function DustLayer({ stars, className, motionOn }: { stars: ReturnType<typeof makeDust>; className: string; motionOn: boolean }) {
  return (
    <div className={`absolute inset-0 ${className}`}>
      {stars.map((d) => (
        <span
          key={d.id}
          data-body-dust="" className="star-dust"
          style={
            {
              left: `${d.x}%`,
              top: `${d.y}%`,
              width: d.size,
              height: d.size,
              background: d.tint,
              boxShadow: d.glow ? `0 0 6px 1px ${d.tint}59` : undefined,
              "--o-min": d.oMin,
              "--o-max": d.oMax,
              animation: motionOn && d.id<10 ? `star-twinkle ${d.dur}s ease-in-out ${d.delay}s infinite` : "none",
              opacity: motionOn && d.id<10 ? undefined : (d.oMin + d.oMax) / 2,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

export default function SkyDust({count,seed}:{count:number;seed?:number}) {
  const [far,near]=useMemo(()=>{
    const farCount=Math.ceil(count*.7),actualSeed=seed||fallbackSeed
    return [makeDust(actualSeed,farCount,[1,1,1.5]),makeDust(actualSeed^0x51ef,count-farCount,[1.5,2,2.5])]
  },[count,seed]);
  const { motionOn } = useMotion();
  const ref = useRef<HTMLDivElement>(null);

  const hasDust = count > 0;
  useEffect(() => {
    const layer = ref.current;
    if (!motionOn || !hasDust || !layer) return;
    const draw = (progress: number) => {
      layer.style.setProperty("--dust-far-y", `${-5 * progress}%`);
      layer.style.setProperty("--dust-near-y", `${-12 * progress}%`);
    };
    let stop: (() => void) | undefined;
    let disposed = false;
    let inView = typeof IntersectionObserver !== "function";
    const sync = () => {
      const active = inView && !document.hidden;
      layer.toggleAttribute("data-dust-active", active);
      if (active) {
        stop ??= trackScrollProgress(layer, "body", draw);
      } else {
        stop?.();
        stop = undefined;
      }
    };
    // 首屏底边与星野相接时，交集面积仍为零。等真正露出星野再启动。
    const observer = inView ? null : new IntersectionObserver(entries => {
      const entry = entries.at(-1);
      if (!entry || disposed) return;
      inView = entry.isIntersecting && entry.intersectionRatio > 0;
      sync();
    }, { threshold: 0.000001 });
    observer?.observe(layer);
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      disposed = true;
      observer?.disconnect();
      document.removeEventListener("visibilitychange", sync);
      stop?.();
      layer.removeAttribute("data-dust-active");
      layer.style.removeProperty("--dust-far-y");
      layer.style.removeProperty("--dust-near-y");
    };
  }, [motionOn, hasDust]);
  if(!count)return null;

  return (
    <div ref={ref} aria-hidden="true" className="sky-dust pointer-events-none absolute inset-0 z-0 overflow-hidden">
      {/* 极光余晖（比首屏淡得多） */}
      <div
        className="anim-glow absolute -left-40 top-[12%] h-[30rem] w-[30rem] rounded-full opacity-30"
        style={{ background: "radial-gradient(circle, rgba(var(--violet-rgb),.12), transparent 62%)" }}
      />
      <div
        className="anim-glow absolute -right-40 top-[58%] h-[28rem] w-[28rem] rounded-full opacity-25"
        style={{ background: "radial-gradient(circle, rgba(var(--cyan-rgb),.1), transparent 62%)", animationDelay: "-6s" }}
      />
      <DustLayer stars={far} className="dust-far opacity-70" motionOn={motionOn} />
      <DustLayer stars={near} className="dust-near opacity-80" motionOn={motionOn} />
      {/* 一颗下半页专属的流星（班次与首屏错开） */}
      <div className="shooting-star shooting-star-b" style={{ top: "22%" }} />
    </div>
  );
}
