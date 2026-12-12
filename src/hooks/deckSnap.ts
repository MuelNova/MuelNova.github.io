// A tall chapter has a range of valid reading positions, not just one stop.
// Enter it from above at its title, or from below with its last lines visible.
export function deckTarget(
  panels: readonly { top: number; height: number }[],
  from: number, y: number, viewport: number, maxY: number,
) {
  const down = y > from;
  let next = down ? maxY : 0;
  let nearest = y < maxY / 2 ? 0 : maxY;

  for (const { top, height } of panels) {
    if (!height) continue;
    const start = Math.min(top, maxY);
    const end = Math.min(maxY, Math.max(start, top + height - viewport));
    if (y >= start && y <= end) return y;

    const edge = y < start ? start : end;
    if (Math.abs(edge - y) < Math.abs(nearest - y)) nearest = edge;
    if (down && start > from + 2) next = Math.min(next, start);
    if (!down && end < from - 2) next = Math.max(next, end);
  }

  // Don't pull a long fling back to the first chapter it crossed.
  const passed = down ? y > next : y < next;
  return Math.abs(y - from) >= 90 && !passed ? next : nearest;
}

export function enableDeckSnap() {
  let lastY = window.scrollY;
  let from: number | undefined;
  let timer = 0;
  let frame = 0;
  const events = new AbortController();
  const options = { passive: true, signal: events.signal };

  function cancel() {
    window.clearTimeout(timer);
    cancelAnimationFrame(frame);
    from = undefined;
  }

  function settle() {
    const start = from;
    from = undefined;
    const y = window.scrollY;
    if (start === undefined || y === start) return;

    // Measure once after native scrolling (including trackpad inertia) stops.
    const panels = Array.from(document.querySelectorAll("#sky, .deck-panel"), el => {
      const { top, height } = el.getBoundingClientRect();
      return { top: y + top, height };
    });
    const viewport = window.innerHeight;
    const maxY = Math.max(0, document.documentElement.scrollHeight - viewport);
    const distance = deckTarget(panels, start, y, viewport, maxY) - y;
    if (Math.abs(distance) <= 1 || Math.abs(distance) > viewport) return;

    const duration = Math.min(550, 250 + 400 * Math.abs(distance) / viewport);
    const began = performance.now();
    function glide(now: number) {
      const t = Math.max(0, Math.min(1, (now - began) / duration));
      const ease = t === 1 ? 1 : 1 - 2 ** (-10 * t);
      // A reversal may reach us before the scroll event for this frame.
      lastY = y + distance * ease;
      window.scrollTo({ top: lastY, behavior: "instant" });
      if (t < 1) frame = requestAnimationFrame(glide);
    }
    frame = requestAnimationFrame(glide);
  }

  function defer() {
    if (from === undefined) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(settle, 90);
  }

  // Only a wheel gesture arms the magnet. Fragment navigation, keyboard
  // scrolling, focus changes and browser history retain their own destinations.
  window.addEventListener("wheel", event => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey) return cancel();
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    cancelAnimationFrame(frame);
    // The compositor can already have applied the first wheel delta before
    // this passive handler runs. Start at the last reported scroll position.
    from ??= lastY;
    defer();
  }, options);
  window.addEventListener("scroll", () => {
    lastY = window.scrollY;
    defer();
  }, options);
  for (const type of ["pointerdown", "touchstart", "keydown", "click", "resize", "pagehide", "popstate", "hashchange"]) {
    window.addEventListener(type, cancel, options);
  }
  return () => { events.abort(); cancel(); };
}
