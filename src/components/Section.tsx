import {hasPaint,useSitePaint} from "@/homeboot/useSiteContent";
import type { ReactNode } from "react";
import "./section.css";

/** 四角星本体（与导航星标同一个形状），平移缩放到星座节点上 */
function Star({ cx, cy, k, fill, delay }: { cx: number; cy: number; k: number; fill: string; delay: number }) {
  return (
    <g transform={`translate(${cx - 5 * k} ${cy - 5 * k}) scale(${k})`}>
      <path
        className="constel-star"
        d="M5 0 L6.1 3.9 L10 5 L6.1 6.1 L5 10 L3.9 6.1 L0 5 L3.9 3.9 Z"
        fill={fill}
        style={{ animationDelay: `${delay}s` }}
      />
    </g>
  );
}

/**
 * 下半页章节骨架：片假名 + 标题 + 会描画自己的星座枝。
 * 星空语言的三大件一次给齐；入视动画由 useRevealAll 加 .in-view 触发。
 */
export default function Section({
  id,
  kana,
  title,
  action,
  children,
}: {
  id: string;
  kana: string;
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const headings=hasPaint(useSitePaint(),"navigation"), showTitle=headings||id==="cv";
  return (
    <section
      id={id}
      aria-labelledby={showTitle?`${id}-title`:undefined}
      className="deck-panel relative mx-auto flex w-full max-w-[60rem] flex-col justify-center px-5 sm:px-10"
    >
      {headings&&<p aria-hidden="true" className="section-kana reveal font-pixel" style={{ color: "var(--sig)" }}>
        {kana}
      </p>}
      {showTitle&&<div className="section-heading reveal mt-2 flex items-center" data-has-action={action ? true : undefined} style={{ animationDelay: "0.08s" }}>
        <h2 id={`${id}-title`} className="section-title" tabIndex={-1}>
          {title}
          {headings&&<span aria-hidden="true" className="section-period" style={{ color: "var(--accent)" }}>
            .
            <span className="sparkle section-landing-star" />
          </span>}
        </h2>
        {/* 星座枝：标题旁的一小段星空，入视时两段连线描画、三颗星错峰弹入 */}
        {headings&&<svg className="section-constellation hidden sm:block" viewBox="0 0 190 32" fill="none" aria-hidden="true">
          <line className="constel-seg" x1="10" y1="22" x2="96" y2="9" pathLength={100} stroke="rgba(var(--cyan-rgb),.5)" strokeWidth="1" />
          <line className="constel-seg seg-2" x1="96" y1="9" x2="180" y2="19" pathLength={100} stroke="rgba(var(--cyan-rgb),.4)" strokeWidth="1" />
          <Star cx={10} cy={22} k={1.1} fill="var(--pink)" delay={0.05} />
          <Star cx={96} cy={9} k={0.85} fill="var(--cyan)" delay={0.55} />
          <Star cx={180} cy={19} k={1.25} fill="var(--yellow)" delay={1.15} />
        </svg>}
        {action}
      </div>}
      <div className="reveal mt-6 sm:mt-8" style={{ animationDelay: "0.16s" }}>
        {children}
      </div>
    </section>
  );
}
