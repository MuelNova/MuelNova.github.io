import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {safeContactUrl,safeProjectUrl} from "@/homeboot/siteFrame";
import type { Star } from "@/data/stars";

const COLORS: Record<Star["color"], { core: string; glow: string }> = {
  pink: { core: "var(--pink)", glow: "rgba(var(--pink-rgb)," },
  cyan: { core: "var(--cyan)", glow: "rgba(var(--cyan-rgb)," },
  violet: { core: "var(--violet)", glow: "rgba(var(--violet-rgb)," },
  yellow: { core: "var(--yellow)", glow: "rgba(var(--yellow-rgb)," },
};

/** 单颗星：按钮语义，hover/focus/tap 展开气泡卡。 */
export default function StarNode({
  star, note, isMobile,
  open,
  onToggle,
  onClose,
}: {
  isMobile: boolean;
  star: Star; note?:{body:string;foot:string};
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
}) {
  const c = COLORS[star.color];
  const [hover, setHover] = useState(false);
  const [portalHost, setPortalHost] = useState<Element | null>(null);
  const bindHost = useCallback((node: HTMLDivElement | null) => {
    if (node && isMobile) setPortalHost(node.closest("[data-guest-site]") ?? node.ownerDocument.body);
  }, [isMobile]);
  const [visited, setVisited] = useState(false);
  // 移动端触屏的 hover/focus 会粘住（按钮不会失焦），只认 open，否则卡片关不掉
  const active = open || (!isMobile && hover);
  const showCard = visited || active;
  // Keep a previously opened card mounted so its close transition can finish.
  if (active && !visited) setVisited(true);
  const sx = isMobile && star.mx != null ? star.mx : star.x;
  const sy = isMobile && star.my != null ? star.my : star.y;

  // Esc 关闭
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setHover(false);
        if (open) onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, open, onClose]);

  // 气泡卡朝向：星在右半屏往左弹，左半屏往右弹；太靠上往下，太靠下往上
  const flipX = sx > 55;
  const flipY = sy > 55;

  return (
    <div
      ref={bindHost}
      className="anim-star-drift absolute"
      style={{ left: `${sx}%`, top: `${sy}%`, animationDelay: `${star.drift}s`, zIndex: active ? 30 : 10 }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setHover(false);
      }}
    >
      <button
        data-site-star={star.id}
        aria-expanded={active}
        aria-label={`${star.label}: ${open ? "collapse" : "expand"}`}
        onClick={onToggle}
        className="group relative block cursor-pointer border-0 bg-transparent p-3"
        style={{ transform: "translate(-50%, -50%)" }}
      >
        {/* 星环（激活时扩散） */}
        <span
          aria-hidden="true"
          className="absolute left-1/2 top-1/2 rounded-full border-2 transition-all duration-500"
          style={{
            width: star.size * 2.4,
            height: star.size * 2.4,
            transform: `translate(-50%,-50%) scale(${active ? 1 : 0.3})`,
            borderColor: `${c.glow}${active ? 0.7 : 0})`,
            boxShadow: active ? `0 0 30px ${c.glow}0.5)` : "none",
          }}
        />
        {/* 四角星体 */}
        <span
          aria-hidden="true"
          className={`sparkle block transition-transform duration-300 ${star.featured ? "anim-twinkle" : ""}`}
          style={{
            width: star.size,
            height: star.size,
            background: c.core,
            transform: `scale(${active ? 1.35 : 1}) rotate(${active ? 45 : 0}deg)`,
            boxShadow: `0 0 ${star.size}px ${c.glow}0.9), 0 0 ${star.size * 2}px ${c.glow}0.4)`,
            animationDelay: `${star.drift}s`,
          }}
        />
        {/* 星名小注 */}
        <span
          aria-hidden="true"
          className="absolute left-1/2 top-full mt-1 -translate-x-1/2 whitespace-nowrap font-pixel text-[10px] tracking-[0.2em] transition-opacity"
          style={{ color: c.core, opacity: active || star.featured ? 0.95 : 0.55 }}
        >
          {star.kicker}
        </span>
      </button>

      {/* 气泡卡：桌面原位弹出；移动端 Portal 到 body 屏幕居中（避开 transformed 祖先） */}
      {showCard && (isMobile && portalHost ? (
        createPortal(
          <>
            <div
              className="star-card-backdrop"
              data-open={active}
              onClick={onClose}
              aria-hidden="true"
            />
            <div role="dialog" aria-label={star.label} inert={!active} className="star-card-mobile" data-open={active}>
              <CardBody star={star} note={note} color={c.core} />
            </div>
          </>,
          portalHost
        )
      ) : (
        <div
          role="dialog"
          aria-label={star.label}
          inert={!active}
          className="star-card"
          style={{
            [flipX ? "right" : "left"]: "50%",
            [flipY ? "bottom" : "top"]: "calc(100% + 14px)",
            transformOrigin: `${flipX ? "right" : "left"} ${flipY ? "bottom" : "top"}`,
            zIndex: 60,
          }}
          data-open={active}
        >
          <CardBody star={star} note={note} color={c.core} />
        </div>
      ))}
    </div>
  );
}

function CardBody({ star, color, note }: { star: Star; color: string; note?:{body:string;foot:string} }) {
  const ct = star.content;
  return (
    <div
      className="w-[78vw] max-w-xs rounded-2xl border p-4 backdrop-blur-md sm:w-72 sm:max-w-none"
      style={{
        background: "rgba(var(--bg3-rgb),.88)",
        borderColor: color,
        boxShadow: `0 8px 40px -8px ${color}55, 0 0 0 1px ${color}22`,
      }}
    >
      <p className="font-pixel text-[10px] tracking-[0.3em]" style={{ color }}>{star.kicker}</p>
      <h3 className="mt-1 font-black text-white">{ct.title}</h3>

      {note?.body&&<p className="mt-2 whitespace-pre-line text-[13px]">{note.body}</p>}
      {ct.kind === "text" && (
        <>
          <p className="mt-2 whitespace-pre-line text-[13px] leading-relaxed" style={{ color: "var(--muted)" }}>{ct.body}</p>
          {ct.foot && <p className="mt-2 font-mono text-[11px]" style={{ color: "var(--faint)" }}>{ct.foot}</p>}
        </>
      )}

      {ct.kind === "list" && (
        <ul className="mt-2 space-y-1.5">
          {ct.items.map((it,i) => {
            const url=safeProjectUrl(it.url);return (
            <li key={i}>
              <a href={url} target={url?"_blank":undefined} rel="noreferrer" className="group text-[13px] no-underline">
                <span className="font-mono font-bold text-white group-hover:underline">{it.name}{url&&" ↗"}</span>{" "}
                <span style={{ color: "var(--muted)" }}>{it.desc}</span>
              </a>
            </li>
          )})}
        </ul>
      )}

      {ct.kind === "links" && (
        <ul className="mt-2 space-y-1.5">
          {ct.links.map((l,i) => {
            const url=safeContactUrl(l.url);return (
            <li key={i}>
              <a href={url} target={url&&!url.startsWith("mailto:")?"_blank":undefined} rel="noreferrer" className="group flex justify-between text-[13px] no-underline">
                <span className="font-pixel text-[10px] tracking-widest" style={{ color }}>{l.label}</span>
                <span className="font-mono text-white group-hover:underline">{l.handle}{url&&" ↗"}</span>
              </a>
            </li>
          )})}
        </ul>
      )}
      {note?.foot&&<p className="mt-2 text-[11px]">{note.foot}</p>}
    </div>
  );
}
