import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {useSiteContent} from "@/homeboot/useSiteContent";
import {safeProjectUrl} from "@/homeboot/siteFrame";
import { navigation, profile as baseProfile } from "@/data/content";
import { useMotion } from "@/hooks/useMotion";

const NAV_IDS = navigation().map((n) => n.id);
/** 标签里手写的 ✦ 由星标组件接管，避免重复 */
const clean = (label: string) => label.replace(/^✦\s*/, "");

/** 滚动侦查：视口中段（-40% ~ -55% 带状区）落在哪个 section，哪个就是「当前星」 */
function useScrollSpy() {
  const [active, setActive] = useState(NAV_IDS[0]);
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && setActive(e.target.id)),
      { rootMargin: "-40% 0px -55% 0px" }
    );
    NAV_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, []);
  return active;
}

/** 是否还悬在星空首屏上（决定导航是「浮在天上」还是「凝成仪器」）
 *  迟滞：几乎飞出首屏才凝壳（<8%），明显回到首屏才展开（>30%）——
 *  否则磁吸/吸附停在边界附近时两态反复翻转，肉眼看到的就是「抖一下」。
 *  注意：IO 会把一拍内连穿多条阈值的记录合并成一次回调（磁吸 expo 前段极快，
 *  三条阈值常合并成一帧），必须取批次的最后一条作为最终状态——只读第一条会
 *  把「已回到首屏」判丢，导航就卡在胶囊态再不铺开。 */
function useOverSky() {
  const [over, setOver] = useState(true);
  useEffect(() => {
    const el = document.getElementById("sky");
    if (!el) return;
    const o = new IntersectionObserver(
      (entries) => {
        const e = entries[entries.length - 1];
        setOver((prev) => (prev ? e.intersectionRatio > 0.08 : e.intersectionRatio > 0.3));
      },
      { threshold: [0, 0.08, 0.3] }
    );
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return over;
}

/** 四角星标：默认描边，hover 旋转亮起，当前章节实心带辉光（星图上的「你在这里」） */
function StarMark({ active }: { active?: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 10 10" className={`nav-star${active ? " nav-star-active" : ""}`}>
      <path d="M5 0 L6.1 3.9 L10 5 L6.1 6.1 L5 10 L3.9 6.1 L0 5 L3.9 3.9 Z" />
    </svg>
  );
}

export default function Nav() {
  const page=useSiteContent(),nav=navigation(page?.navLabels);
  const github=safeProjectUrl((page?.profile??baseProfile).github);
  const { motionOn, toggle } = useMotion();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const active = useScrollSpy();
  const overSky = useOverSky();

  // 两态切换时子块的铺 ⇆ 拢：外壳瞬时切换排布（此刻透明，切换本身看不见），
  // 用 FLIP 让词标 / 链接组 / 操作组从旧排布滑入新排布；毛玻璃外观由 CSS 过渡接管。
  // 宽度绝不做动画——fit-content 内禀尺寸插值不可靠，且宽度补间会把链接挤换行，
  // 肉眼就是「高一下又突然矮回去」。
  const shellRef = useRef<HTMLElement>(null);
  const prevOver = useRef(overSky);
  const prevRects = useRef<DOMRect[] | null>(null);
  const flips = useRef(new Set<Animation>());

  useLayoutEffect(() => {
    if (!motionOn) return;
    const running = flips.current;
    const reset = () => {
      running.forEach(animation => animation.cancel());
      running.clear();
      prevRects.current = null;
    };
    window.addEventListener("resize", reset);
    return () => {
      window.removeEventListener("resize", reset);
      reset();
    };
  }, [motionOn]);

  // 无依赖数组：每次提交都跑。空闲（无在途 FLIP）时持续记录真实排布，
  // 滚动侦查重渲染、窗口 resize、字体晚载造成的位移都被自然吸收。
  useLayoutEffect(() => {
    const el = shellRef.current;
    const flipping = prevOver.current !== overSky;
    prevOver.current = overSky;
    if (!el || !motionOn || typeof el.animate !== "function") return;
    const kids = Array.from(el.children) as HTMLElement[];
    if (!flipping) {
      if (flips.current.size === 0) prevRects.current = kids.map((k) => k.getBoundingClientRect());
      return;
    }
    // 视觉位置含在途 FLIP 的位移；先取消，量到的才是新布局的真实位置。
    // 只取消自己建的动画（getAnimations 会误伤子项自身的 hover/颜色过渡）
    const visual = flips.current.size ? kids.map((k) => k.getBoundingClientRect()) : null;
    flips.current.forEach((a) => a.cancel());
    flips.current.clear();
    const base = kids.map((k) => k.getBoundingClientRect());
    const prev = prevRects.current;
    prevRects.current = base;
    kids.forEach((k, i) => {
      // 优先从被打断的可视位置接起；否则从上一布局滑来
      let dx = visual ? visual[i].left - base[i].left : 0;
      let dy = visual ? visual[i].top - base[i].top : 0;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && prev) {
        dx = prev[i].left - base[i].left;
        dy = prev[i].top - base[i].top;
      }
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      const anim = k.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0px, 0px)" }],
        { duration: 500, easing: "cubic-bezier(0.16, 1, 0.3, 1)" } // --ease-out
      );
      flips.current.add(anim);
      const settle = () => flips.current.delete(anim);
      anim.finished.then(settle, settle);
    });
  });

  // 仅取消菜单时回到按钮；页内链接的焦点交给目标章节。
  const dismiss = useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    const trigger = triggerRef.current;
    const close = menu?.querySelector("button");
    if (!open || !menu || !trigger || !close) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        dismiss();
      } else if (e.key === "Tab") {
        // An invalid guest GitHub URL has no href and isn't a tab stop.
        const links = menu.querySelectorAll<HTMLAnchorElement>("a[href]");
        const last = links[links.length - 1] ?? close;
        if (!menu.contains(document.activeElement) || document.activeElement === (e.shiftKey ? close : last)) {
          e.preventDefault();
          (e.shiftKey ? last : close).focus();
        }
      }
    };
    let focusFrame = 0;
    const keepFocus = () => {
      if (menu.contains(document.activeElement)) return;
      // A section click can focus its heading before React unmounts the menu.
      cancelAnimationFrame(focusFrame);
      focusFrame = requestAnimationFrame(() => {
        if (!menu.contains(document.activeElement)) close.focus();
      });
    };
    const closeIfDesktop = () => {
      // Remix can keep the compact layout even on a wide viewport.
      if (window.getComputedStyle(trigger).display !== "none") return;
      setOpen(false);
      shellRef.current?.querySelector<HTMLAnchorElement>("ul a[aria-current]")?.focus({ preventScroll: true });
    };
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    close.focus({ preventScroll: true });
    document.addEventListener("keydown", onKey);
    document.addEventListener("focusin", keepFocus);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(closeIfDesktop) : null;
    observer?.observe(trigger);
    window.addEventListener("resize", closeIfDesktop);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", keepFocus);
      cancelAnimationFrame(focusFrame);
      observer?.disconnect();
      window.removeEventListener("resize", closeIfDesktop);
      document.body.style.overflow = prev;
    };
  }, [open, dismiss]);

  const itemAnimation = (index: number) => motionOn
    ? `pop-in .6s var(--ease-pop) both ${0.08 + index * 0.05}s`
    : "none";

  return (
    <header className="fixed inset-x-0 top-0 z-50">
      <nav
        ref={shellRef}
        aria-label="Main navigation"
        className={
          overSky
            ? "nav-shell nav-over-sky mx-3 flex items-center justify-between gap-3 rounded-full border px-4 sm:mx-5"
            : "nav-shell mx-auto flex w-fit max-w-[calc(100%-1.5rem)] items-center justify-between gap-4 rounded-full border px-4"
        }
        style={
          overSky
            ? { marginTop: "1rem", padding: "0.625rem 1rem", background: "transparent", borderColor: "transparent" }
            : {
                marginTop: "0.75rem",
                padding: "0.45rem 1.25rem",
                background: "rgba(11,7,19,.55)",
                borderColor: "rgba(244,239,255,.12)",
                backdropFilter: "blur(14px)",
                WebkitBackdropFilter: "blur(14px)",
                boxShadow: "0 10px 36px -14px rgba(255,110,199,.35), inset 0 1px 0 rgba(255,255,255,.07)",
              }
        }
      >
        {/* 词标：zm✦md，句点换成一颗明灭的小星 */}
        <a href="#sky" aria-label="zm.md" className="text-chroma flex shrink-0 items-center font-pixel text-lg tracking-wider" style={{ color: "var(--pink)" }}>
          zm<span aria-hidden="true" className="sparkle anim-twinkle mx-[2px] inline-block h-2.5 w-2.5" style={{ background: "var(--cyan)" }} />md
        </a>

        <ul className="hidden min-w-0 !flex-nowrap items-center gap-0.5 lg:flex">
          {nav.map((n) => (
            <li key={n.id} className="min-w-0">
              <a
                href={`#${n.id}`}
                title={clean(n.label)}
                aria-current={active === n.id ? "location" : undefined}
                className="flex items-center gap-1.5 rounded-full px-1.5 py-1.5 text-sm transition-colors xl:px-2.5"
                style={{
                  color: active === n.id ? "var(--ink)" : "var(--muted)",
                  textShadow: active === n.id ? "0 0 14px rgba(255,110,199,.6)" : undefined,
                }}
              >
                <StarMark active={active === n.id} />
                <span className="truncate">{clean(n.label)}</span>
              </a>
            </li>
          ))}
        </ul>

        <div className="flex shrink-0 items-center gap-2">
          <button
            onClick={toggle}
            aria-pressed={motionOn}
            title={motionOn ? "Turn motion off" : "Turn motion on"}
            className="flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-mono text-xs transition hover:bg-white/5"
            style={{ borderColor: overSky ? "transparent" : "var(--line)", color: "var(--muted)" }}
          >
            <span className="relative inline-flex h-3 w-3 items-center justify-center">
              {motionOn && (
                <span aria-hidden="true" className="anim-spin-slow absolute -inset-1 rounded-full border border-dashed" style={{ borderColor: "rgba(255,224,102,.65)" }} />
              )}
              <span aria-hidden="true" className="text-[10px] leading-none">{motionOn ? "✦" : "✧"}</span>
            </span>
            <span aria-hidden="true">{motionOn ? "motion" : "still"}</span>
            <span className="sr-only">Toggle motion</span>
          </button>
          <a
            data-profile-link="github" href={github}
            target="_blank"
            rel="noreferrer"
            className="hidden rounded-full px-3 py-1.5 font-mono text-xs transition hover:bg-white/5 sm:block"
            style={{ color: "var(--cyan)" }}
          >
            github ↗
          </a>
          <button
            ref={triggerRef}
            className="rounded-full px-3 py-1.5 text-sm transition hover:bg-white/5 lg:hidden"
            style={{ color: "var(--ink)" }}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-controls="mobile-nav"
            onClick={() => setOpen((v) => !v)}
          >
            <span className="sr-only">Open menu</span>
            <span aria-hidden="true">{open ? "✕" : "☰"}</span>
          </button>
        </div>
      </nav>

      {/* 移动端全屏星空菜单：项随星标错峰弹入 */}
      {open && (
        <div ref={menuRef} id="mobile-nav" role="dialog" aria-modal="true" aria-label="Navigation menu" className="fixed inset-0 z-[60] flex flex-col overflow-x-hidden overflow-y-auto overscroll-contain lg:hidden" style={{ background: "linear-gradient(180deg, #150c26 0%, var(--bg) 70%)" }}>
          <div aria-hidden="true" className="texture-dots pointer-events-none absolute inset-0 opacity-40" />
          <div aria-hidden="true" className="pointer-events-none absolute -right-10 -top-10 h-44 w-44 rounded-full" style={{ background: "radial-gradient(circle, rgba(255,230,180,.28), transparent 70%)" }} />
          <button
            className="absolute right-4 top-4 z-10 flex h-9 w-9 items-center justify-center rounded-full border text-base backdrop-blur-sm"
            style={{ color: "var(--ink)", borderColor: "var(--line)", background: "rgba(11,7,19,.55)" }}
            aria-label="Close menu"
            onClick={dismiss}
          >
            ✕
          </button>
          <ul className="relative flex grow flex-col items-center justify-center gap-7 px-5 py-16">
            {nav.map((n, i) => (
              <li key={n.id} className="max-w-full [overflow-wrap:anywhere]" style={{ animation: itemAnimation(i) }}>
                <a
                  href={`#${n.id}`}
                  onClick={() => setOpen(false)}
                  aria-current={active === n.id ? "location" : undefined}
                  className="flex items-center gap-3 text-2xl font-black tracking-wide"
                  style={{ color: active === n.id ? "var(--ink)" : "var(--muted)" }}
                >
                  <StarMark active={active === n.id} />
                  {clean(n.label)}
                </a>
              </li>
            ))}
            <li style={{ animation: itemAnimation(nav.length) }}>
              <a data-profile-link="github" href={github} onClick={github ? dismiss : undefined} target="_blank" rel="noreferrer" className="font-mono text-sm" style={{ color: "var(--cyan)" }}>
                github ↗
              </a>
            </li>
          </ul>
        </div>
      )}
    </header>
  );
}
