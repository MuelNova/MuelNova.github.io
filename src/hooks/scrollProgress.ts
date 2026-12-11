// The hero starts at the top of the viewport; the lower sky enters from the bottom.
export function trackScrollProgress(
  element: HTMLElement,
  range: "hero" | "body",
  draw: (progress: number) => void,
) {
  let frame = 0;
  let previous = -1;

  function update() {
    frame = 0;
    const { top, height } = element.getBoundingClientRect();
    if (height <= 0) return;
    const lead = range === "body" ? window.innerHeight : 0;
    const progress = Math.max(0, Math.min(1, (lead - top) / (lead + height)));
    if (progress === previous) return;
    previous = progress;
    draw(progress);
  }

  function queue() {
    if (!frame && !document.hidden) frame = requestAnimationFrame(update);
  }

  const resize = typeof ResizeObserver === "function" ? new ResizeObserver(queue) : null;
  resize?.observe(element);
  window.addEventListener("scroll", queue, { passive: true });
  window.addEventListener("resize", queue);
  document.addEventListener("visibilitychange", queue);
  update();
  return () => {
    resize?.disconnect();
    window.removeEventListener("scroll", queue);
    window.removeEventListener("resize", queue);
    document.removeEventListener("visibilitychange", queue);
    cancelAnimationFrame(frame);
  };
}
