// Native fragment navigation owns scrolling. Follow its progress even on
// touch screens, where smooth scroll timing depends on the browser.
export function flyToSection(anchor: HTMLAnchorElement, panel: HTMLElement) {
  const home = panel.id === "sky";
  const id = anchor.dataset.flightSource;
  const origin = id ? Array.from(document.querySelectorAll<HTMLElement>("[data-site-star]"))
    .find(button => button.dataset.siteStar === id)?.querySelector<HTMLElement>(".sparkle") : null;
  const wordmark = document.querySelector<HTMLElement>(".hero-wordmark-star");
  const source = home ? anchor.querySelector<HTMLElement>(".sparkle") : origin ?? wordmark;
  const landing = home ? wordmark : panel.querySelector<HTMLElement>(".section-landing-star");
  if (!source || !landing) return;

  const start = source.getBoundingClientRect();
  const from = window.scrollY;
  const distance = Math.min(panel.getBoundingClientRect().top,
    document.documentElement.scrollHeight - innerHeight - from);
  if (!start.width || start.bottom <= 0 || start.top >= innerHeight || Math.abs(distance) < 1) return;

  const star = document.createElement("span");
  star.className = "sparkle guide-star";
  star.setAttribute("aria-hidden", "true");
  const tint = getComputedStyle(source).backgroundColor;
  Object.assign(star.style, {
    width: `${start.width}px`, height: `${start.height}px`, backgroundColor: tint,
    transform: `translate3d(${start.left}px, ${start.top}px, 0)`,
  });
  const trail = [0.45, 0.25, 0.12].map(opacity => {
    const dot = star.cloneNode() as HTMLElement;
    dot.style.opacity = String(opacity);
    return dot;
  });
  document.body.append(...trail, star);
  source.dataset.flying = "";

  const input = new AbortController();
  let frame = 0;
  function stop() {
    cancelAnimationFrame(frame);
    input.abort();
    star.remove();
    trail.forEach(dot => dot.remove());
    source?.removeAttribute("data-flying");
  }
  function reset() {
    stop();
    landing?.removeAttribute("data-landed");
    landing?.style.removeProperty("--guide-tint");
  }
  for (const type of ["wheel", "touchstart", "pointerdown", "keydown", "pagehide", "resize"]) {
    window.addEventListener(type, reset, { signal: input.signal, passive: true });
  }

  const started = performance.now();
  const tick = (now: number) => {
    if (!source.isConnected || !landing.isConnected || now - started > 2000) { reset(); return; }
    const remaining = distance - (window.scrollY - from);
    const scrolled = Math.max(0, Math.min(1, 1 - Math.max(0, Math.abs(remaining) - 1) / Math.abs(distance)));
    const t = Math.min(1, (now - started) / 480);
    const progress = Math.min(scrolled, t * t * (3 - 2 * t));
    const end = landing.getBoundingClientRect();
    // Subtract the remaining scroll so the star aims at the dot's eventual viewport position.
    const dx = end.left + end.width / 2 - (start.left + start.width / 2);
    const dy = end.top + end.height / 2 - remaining - (start.top + start.height / 2);
    const place = (node: HTMLElement, p: number, size: number) => {
      const arc = 4 * p * (1 - p);
      const x = start.left + dx * p + Math.min(innerWidth * .05, 50) * arc;
      const y = start.top + dy * p - Math.min(innerHeight * .07, 56) * arc;
      const scale = size * (1 + (end.width / start.width - 1) * p);
      node.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${90 * p}deg) scale(${scale})`;
    };
    place(star, progress, 1);
    trail.forEach((dot,i) => place(dot, Math.max(0,progress-(i+1)*.045), .5-i*.12));

    if (progress === 1 && Math.abs(remaining) <= 2) {
      if (!home) {
        landing.style.setProperty("--guide-tint", tint);
        landing.dataset.landed = "";
      }
      stop();
      landing.animate?.([{scale:1.8}, {scale:1}], {duration:360,easing:"ease-out"});
    } else {
      frame = requestAnimationFrame(tick);
    }
  };
  frame = requestAnimationFrame(tick);
  return reset;
}
