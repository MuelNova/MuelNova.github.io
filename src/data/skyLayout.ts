import type { Star } from "./stars";

/** mulberry32：小巧的种子随机数发生器（同种子 => 同一片星空） */
export function mulberry32(seed: number) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 每访种子：当场随机，每次加载都不一样 */
export function freshSeed(): number {
  return (Math.random() * 4294967296) >>> 0;
}

export type SkyFrame = {
  width: number;
  height: number;
  navBottom: number;
  heroWidth: number;
  heroHeight: number;
  launcherTop: number;
  launcherWidth?: number;
  hintTop: number;
};

const desktop: SkyFrame = {
  width: 1280, height: 800, navBottom: 76, heroWidth: 560, heroHeight: 260,
  launcherTop: 730, hintTop: 724,
};
const phone: SkyFrame = {
  width: 390, height: 844, navBottom: 76, heroWidth: 330, heroHeight: 204,
  launcherTop: 788, hintTop: 746,
};

// A cell includes the entire hit target, its label, focus clearance and (when
// there's space) the full +6/-10px excursion of the star-drift keyframes.
const gap = 6;
const minCell = 44 + gap;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));

export function layoutSky(all: readonly Star[], seed: number, frame: SkyFrame = desktop) {
  const { width, height, navBottom, heroWidth, heroHeight, launcherTop, hintTop } = frame;
  const rng = mulberry32(seed ^ 0x9e3779b9);
  const points: Record<string, { x: number; y: number }> = {};
  const top = navBottom + gap;
  const bottom = launcherTop - gap;
  const space = bottom - top;
  const middle = Math.max(heroWidth, width <= 700 ? frame.launcherWidth ?? 0 : 0);
  const side = (width - middle) / 2 - 2 * gap;
  const half = Math.ceil(all.length / 2);
  const featured = all.filter(s => s.featured).length;
  const lower = all.length - featured;
  const split = width < lower * 96 && space - heroHeight >= 3 * 62;
  const balanced = !split && width < lower * 90;
  const upperCount = balanced ? half : featured;
  const lowerCount = all.length - upperCount;
  const lowerRows = split ? 2 : 1;
  const columns = Math.max(upperCount, Math.ceil(lowerCount / lowerRows));

  // On a short, wide screen the launcher is below the copy. Use the two
  // margins beside it instead of squeezing two rows above and below it.
  const flank = side >= 80 && (height < 500 || space - heroHeight < 2 * 66);
  const sideCols = side >= 168 ? 2 : 1;
  const sideRows = Math.ceil(half / sideCols);
  const sideBottom = width <= 700 ? height - gap : bottom;
  const showHint = !flank && Math.min(bottom, hintTop - gap) - top >= heroHeight + (1 + lowerRows) * 80;
  const end = showHint ? Math.min(bottom, hintTop - gap) : bottom;
  const rows = flank ? 0 : 1 + lowerRows;
  const copyHeight = Math.min(heroHeight, Math.max(1, end - top - rows * minCell));
  const rowHeight = Math.min(82, (end - top - copyHeight) / (1 + lowerRows));
  const center = clamp(height / 2,
    top + copyHeight / 2 + (flank ? 0 : rowHeight),
    end - copyHeight / 2 - (flank ? 0 : rowHeight * lowerRows));
  const above = center - copyHeight / 2;
  const below = center + copyHeight / 2;
  const cellWidth = flank ? side / sideCols : (width - 2 * gap) / columns;
  const cellHeight = flank ? (sideBottom - top) / sideRows : Math.min(above - top, (end - below) / lowerRows);
  const drift = !flank && cellWidth >= 116 && cellHeight >= 82;
  const buttonWidth = Math.min(104, Math.floor(cellWidth) - gap - (drift ? 6 : 0));
  const buttonHeight = Math.min(64, Math.floor(cellHeight) - gap - (drift ? 10 : 0));

  // Seeded jitter stays within disjoint cells. Resizing or changing a paint
  // count never changes which random draws belong to a particular button.
  function row(start: number, count: number, x: number, y: number, w: number, h: number) {
    const step = w / count;
    for (let col = 0; col < count; col++) {
      const jitterX = (rng() - .5) * (step - buttonWidth - gap - (drift ? 6 : 0)) * .72;
      const jitterY = (rng() - .5) * (h - buttonHeight - gap - (drift ? 10 : 0)) * .86;
      const cx = x + step * (col + .5) + jitterX - (drift ? 3 : 0);
      // Let the outer stars rise along the sides of the wordmark on wide
      // screens. The center and the full button width stay protected.
      const clearance = Math.abs(cx - width / 2) - (heroWidth + buttonWidth) / 2 - 2 * gap;
      const lift = !flank && !split && start === upperCount && (col === 0 || col === count - 1)
        ? clamp(clearance, 0, copyHeight) * (.32 + .4 * rng()) : 0;
      const cy = y + h / 2 + jitterY + (drift ? 5 : 0) - lift;
      // Constellation lines end at the glyph, 8px above the button centre.
      points[all[start + col].id] = { x: 100 * cx / width, y: 100 * (cy - 8) / height };
    }
  }

  if (flank) {
    for (let i = 0; i < all.length;) {
      const count = Math.min(sideCols, i < half ? half - i : all.length - i);
      row(i, count, i < half ? gap : width - side - gap,
        top + Math.floor((i % half) / sideCols) * cellHeight, side, cellHeight);
      i += count;
    }
  } else {
    row(0, upperCount, gap, top, width - 2 * gap, above - top);
    const first = Math.ceil(lowerCount / lowerRows);
    const h = (end - below) / lowerRows;
    row(upperCount, first, gap, below, width - 2 * gap, h);
    if (split) row(upperCount + first, lowerCount - first, gap, below + h, width - 2 * gap, h);
  }
  return { points, buttonWidth, buttonHeight, drift, showHint, center, scale: copyHeight / (heroHeight || 1) };
}

// The remix poster has no DOM to measure and consumes both aspect ratios.
export function randomLayout(all: Star[], seed = freshSeed()) {
  const wide = layoutSky(all, seed).points;
  const narrow = layoutSky(all, seed, phone).points;
  return Object.fromEntries(all.map(({ id }) => [id, { ...wide[id], mx: narrow[id].x, my: narrow[id].y }]));
}
