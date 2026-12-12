import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { safeContactUrl, safeProjectUrl } from "@/homeboot/siteFrame";
import { useSiteContent } from "@/homeboot/useSiteContent";
import { cvHref, pdfHref } from "@/lib/cvAssets";
import type { Star } from "@/data/stars";

type CardContent = {
  star: Star;
  note?: { body: string; foot: string };
};

type Props = CardContent & {
  isMobile: boolean;
  active: boolean;
  pinned: boolean;
  link?: { id: string; label: string };
  onPreview: (show: boolean) => void;
  onToggle: () => void;
  onClose: () => void;
};

// Keep the card adjacent to its trigger (including the pointer's route to it)
// and in DOM tab order. Convert viewport pixels back into the scaled sky layer.
function positionCard(trigger: HTMLButtonElement, card: HTMLDivElement) {
  const sky = trigger.closest("#sky");
  const origin = trigger.parentElement;
  if (!sky || !origin || !trigger.offsetWidth) return;
  const box = trigger.getBoundingClientRect(), anchor = origin.getBoundingClientRect();
  const bounds = sky.getBoundingClientRect();
  const scale = box.width / trigger.offsetWidth;
  if (!scale) return;
  const nav = sky.parentElement?.querySelector(".nav-shell");
  const left = Math.max(0, bounds.left) + 12, right = Math.min(innerWidth, bounds.right) - 12;
  const top = Math.max(bounds.top, nav?.getBoundingClientRect().bottom ?? 0) + 8;
  const bottom = Math.min(innerHeight, bounds.bottom) - 12;
  const width = Math.min(344 * scale, right - left);
  const above = box.top - top, below = bottom - box.bottom;
  const side = Math.max(above, below) < 300 && Math.max(box.left - left, right - box.right) >= width;
  const maxHeight = side ? bottom - top : Math.min(bottom - top, Math.max(above, below));
  card.style.width = `${width / scale}px`;
  card.style.maxHeight = `${Math.max(0, maxHeight) / scale}px`;
  const height = card.getBoundingClientRect().height;
  // Overlap the invisible hit area by 1px so fractional pixels leave no gap.
  const x = side ? (box.left - left >= width ? box.left - width + 1 : box.right - 1) : anchor.left - width / 2;
  const y = side ? anchor.top - height / 2 : above > below ? box.top - height + 1 : box.bottom - 1;
  card.style.left = `${(Math.max(left, Math.min(x, right - width)) - anchor.left) / scale}px`;
  card.style.top = `${(Math.max(top, Math.min(y, bottom - height)) - anchor.top) / scale}px`;
}

function keepFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "Tab") return;
  const items = event.currentTarget.querySelectorAll<HTMLElement>("button, a[href]");
  const first = items[0], last = items[items.length - 1];
  if (event.target === (event.shiftKey ? first : last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

export default function StarNode({ star, note, isMobile, active, pinned, link, onPreview, onToggle, onClose }: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [portalHost, setPortalHost] = useState<Element | null>(null);
  const bindHost = useCallback((node: HTMLDivElement | null) => {
    if (node && isMobile) setPortalHost(node.closest("[data-guest-site]") ?? node.ownerDocument.body);
  }, [isMobile]);
  const [visited, setVisited] = useState(false);
  if (active && !visited) setVisited(true);

  const dismiss = useCallback(() => {
    if (isMobile || panel.current?.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true });
    onClose();
  }, [isMobile, onClose]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") dismiss(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, dismiss]);

  useLayoutEffect(() => {
    const button = trigger.current, card = panel.current;
    if (!active || !button || !card) return;
    if (isMobile) {
      closeButton.current?.focus({ preventScroll: true });
      return;
    }
    const place = () => positionCard(button, card);
    place();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(place) : null;
    observer?.observe(card);
    observer?.observe(button);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, { passive: true });
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place);
    };
  }, [active, isMobile, portalHost, star.x, star.y]);

  const color = `var(--${star.color})`;
  const card = (visited || active) && (
    <div
      key={isMobile ? "sheet" : "popover"}
      ref={panel}
      id={id}
      role="dialog"
      aria-label={star.label}
      aria-modal={isMobile || undefined}
      inert={!active}
      hidden={!active}
      className={`star-panel ${isMobile ? "star-card-mobile" : "star-card"}`}
      data-open={active}
      style={{ "--star-color": color } as CSSProperties}
      onKeyDown={isMobile ? keepFocus : undefined}
      onTouchStart={event => {
        const point = event.touches[0];
        const scrolled = (event.target as Element).closest(".star-details")?.scrollTop;
        touch.current = event.touches.length === 1 && !scrolled ? { x: point.clientX, y: point.clientY } : null;
      }}
      onTouchEnd={event => {
        const start = touch.current, point = event.changedTouches[0];
        touch.current = null;
        if (!start || !point) return;
        const dy = point.clientY - start.y;
        if (dy > 52 && dy > Math.abs(point.clientX - start.x)) dismiss();
      }}
    >
      {active && <>
        <div className="star-heading">
          <div>
            <p>{star.kicker}</p>
            <h3>{star.content.title}</h3>
          </div>
          <button type="button" ref={closeButton} aria-label="Close star card" onClick={dismiss}>×</button>
        </div>
        <CardBody star={star} note={note} />
        {link && <a className="star-destination" href={`#${link.id}`} data-flight-source={star.id}
          onClick={event => {
            if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onClose();
          }}>
          {link.label}<span aria-hidden="true">↓</span>
        </a>}
      </>}
    </div>
  );

  return (
    <div
      ref={bindHost}
      className="anim-star-drift absolute"
      style={{ left: `${star.x}%`, top: `${star.y}%`, zIndex: active ? 30 : 10 }}
      onMouseEnter={() => onPreview(true)}
      onMouseLeave={event => {
        if (!event.currentTarget.contains(document.activeElement)) onPreview(false);
      }}
      onFocus={() => onPreview(true)}
      onBlur={event => {
        if (isMobile || !active || event.currentTarget.contains(event.relatedTarget)) return;
        if (event.relatedTarget) onClose();
        else onPreview(false);
      }}
    >
      <button
        type="button"
        ref={trigger}
        data-site-star={star.id}
        aria-expanded={active}
        aria-controls={visited || active ? id : undefined}
        aria-haspopup="dialog"
        aria-label={`${star.label}: ${pinned ? "collapse" : active ? "pin" : "expand"}`}
        onClick={onToggle}
        className="star-trigger"
        style={{ "--star-color": color, "--star-size": `${star.size}px` } as CSSProperties}
      >
        <span aria-hidden="true" className="star-face" style={{ animationDelay: `${star.drift}s` }}>
          <span className="sparkle" style={{ background: color }} />
          <span className="star-kicker">{star.kicker}</span>
        </span>
      </button>

      {card && (isMobile && portalHost ? createPortal(<>
        {active && <div className="star-card-backdrop" data-open="true" onClick={dismiss} aria-hidden="true" />}
        {card}
      </>, portalHost) : card)}
    </div>
  );
}

function CvDownloads() {
  const page = useSiteContent();
  return (
    <div className="star-downloads">
      <a href={pdfHref} download="cv.pdf">PDF <span aria-hidden="true">↓</span></a>
      <a href={cvHref("md", page)} download="cv.md">Markdown <span aria-hidden="true">↓</span></a>
      <a href={cvHref("txt", page)} download="cv.txt">TXT <span aria-hidden="true">↓</span></a>
    </div>
  );
}

function CardBody({ star, note }: CardContent) {
  const ct = star.content;
  return (
    <div className="star-details">
      {note?.body && <p>{note.body}</p>}
      {ct.kind === "cv" && <CvDownloads />}
      {ct.kind === "text" && <>
        <p>{ct.body}</p>
        {ct.foot && <small>{ct.foot}</small>}
      </>}
      {ct.kind === "list" && <ul>
        {ct.items.slice(0, 3).map((item, i) => {
          const url = safeProjectUrl(item.url);
          return <li key={i}>
            <a href={url} target={url ? "_blank" : undefined} rel="noreferrer">
              <strong>{item.name}{url && " ↗"}</strong>
              {item.desc}
            </a>
          </li>;
        })}
      </ul>}
      {ct.kind === "links" && <ul>
        {ct.links.map((item, i) => {
          const url = safeContactUrl(item.url);
          return <li key={i}>
            <a href={url} target={url && !url.startsWith("mailto:") ? "_blank" : undefined} rel="noreferrer" className="star-contact">
              {item.label}
              <strong>{item.handle}{url && " ↗"}</strong>
            </a>
          </li>;
        })}
      </ul>}
      {note?.foot && <small>{note.foot}</small>}
    </div>
  );
}
