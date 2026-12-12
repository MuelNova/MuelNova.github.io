import { useEffect, useRef, useState } from "react";
import Section from "@/components/Section";
import { sectionTitles } from "@/data/content";
import { mulberry32 } from "@/data/skyLayout";
import { useMotion } from "@/hooks/useMotion";
import "./publications.css";

const random = mulberry32(2026);
const stardust = Array.from({ length: 165 }, () =>
  `M${Math.round(random() * 900)} ${Math.round(random() * 360)}h.1`
).join("");

// The last stroke of the empty set is a shooting star.
function EmptySet({ onFinish }: { onFinish: () => void }) {
  return (
    <svg className="paper-sky" viewBox="0 0 900 360" preserveAspectRatio="xMidYMid slice" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="paper-ink" x1="0" y1="0" x2=".4" y2="1">
          <stop stopColor="#abdeff" />
          <stop offset=".45" stopColor="#efdaff" />
          <stop offset="1" stopColor="#ffb6d8" />
        </linearGradient>
        <radialGradient id="paper-light">
          <stop stopColor="currentColor" />
          <stop offset=".24" stopColor="currentColor" stopOpacity=".34" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </radialGradient>
        <g id="paper-star">
          <circle r="22" fill="url(#paper-light)" opacity=".64" />
          <path d="M0-10 2-2 10 0 2 2 0 10-2 2-10 0-2-2Z" fill="currentColor" />
        </g>
      </defs>
      <path d={stardust} stroke="#f4eaff" strokeWidth="1.55" strokeLinecap="round" opacity=".6" />
      <path d="M42 136 148 173 206 117 281 131M621 223 709 198 765 237 864 153"
        stroke="#ded5ff" strokeDasharray="2 6" opacity=".32" />
      <g className="paper-echo" color="#e0cbff">
        <use href="#paper-star" transform="translate(148 173) scale(.48)" />
        <use href="#paper-star" transform="translate(206 117) scale(.8)" color="var(--accent)" />
        <use href="#paper-star" transform="translate(281 131) scale(.32)" />
        <use href="#paper-star" transform="translate(621 223) scale(.5)" />
        <use href="#paper-star" transform="translate(709 198) scale(.8)" color="#ffd0ed" />
        <use href="#paper-star" transform="translate(765 237) scale(.4)" />
      </g>
      <g transform="translate(450 180)">
        <g className="paper-halo" stroke="#cfbaff" strokeWidth=".8">
          <circle r="107" strokeDasharray="1 6" />
          {Array.from({ length: 8 }, (_, i) => (
            <path key={i} transform={`rotate(${i * 45})`}
              d="M-33-105Q-14-111-5-109L0-118 5-109Q14-111 33-105M0-111 2-107 0-103-2-107Z" />
          ))}
        </g>
        <path className="paper-orbit" pathLength="1" d="M66-66A93.34 93.34 0 1 1-66 66A93.34 93.34 0 1 1 66-66"
          stroke="url(#paper-ink)" strokeWidth="1.4" strokeLinecap="round" />
        {[[0,.78], [37,.34], [76,.56], [118,.35], [148,.87], [206,.43], [254,.65], [311,.4]].map(([angle, size]) => (
          <g key={angle} transform={`rotate(${angle}) translate(66 -66) rotate(${-angle}) scale(${size})`}>
            <use href="#paper-star" className="paper-node" color={angle < 100 ? "#d3f8ff" : "#ffdaee"}
              style={{ animationDelay: `${angle / 360}s` }} />
          </g>
        ))}
        <path className="paper-slash" pathLength="1" d="M119-119 -119 119" stroke="#fff1d6" strokeWidth="1.5" />
        <g className="paper-meteor" onAnimationEnd={e => { if (e.target === e.currentTarget) onFinish(); }}>
          <g className="paper-trail" transform="rotate(-45)">
            <path d="M-5 0Q21-5 205 0Q21 5-5 0" fill="#fff2ca" />
            <path d="M12 6 92 5M46-6 162-6" stroke="#ffe3f4" strokeWidth=".65" />
          </g>
          <circle r="50" fill="url(#paper-light)" color="#ffafce" />
          <use href="#paper-star" transform="scale(1.35)" color="#fff3ce" />
        </g>
      </g>
    </svg>
  );
}

export default function Publications() {
  const { motionOn } = useMotion();
  const stage = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(0);
  const [playing, setPlaying] = useState(false);

  // Don't play through the scene while scrolling past it to another section.
  useEffect(() => {
    if (!motionOn || count || playing || !stage.current || !window.IntersectionObserver) return;
    let timer: number;
    const observer = new IntersectionObserver(entries => {
      window.clearTimeout(timer);
      if ((entries.at(-1)?.intersectionRatio ?? 0) >= .55) {
        timer = window.setTimeout(() => setPlaying(true), 350);
      }
    }, { threshold: .55 });
    observer.observe(stage.current);
    return () => { observer.disconnect(); window.clearTimeout(timer); };
  }, [motionOn, count, playing]);

  const total = motionOn ? count : Math.max(1, count);
  const busy = motionOn && playing;
  function publish() {
    if (busy) return;
    if (motionOn) setPlaying(true);
    else {
      setPlaying(false);
      setCount(total + 1);
    }
  }
  const phase = !motionOn ? "still" : playing ? "drawing" : count ? "still" : "ready";
  return (
    <Section id="publications" {...sectionTitles.publications}>
      <div className="paper-scene" data-phase={phase} ref={stage}>
        <EmptySet onFinish={() => { setCount(count + 1); setPlaying(false); }} />
        <div className="paper-caption">
          <p aria-live="polite" aria-atomic="true">
            0 papers <span aria-hidden="true">·</span> <em>{total} {total === 1 ? "spell" : "spells"}</em>
          </p>
          <button type="button" aria-disabled={busy} onClick={publish}>&quot;Publish!&quot;</button>
        </div>
      </div>
    </Section>
  );
}
