// Shared by the online and single-file builds.
export function sceneStyle(p: string, attr: string, ready: string) {
  return `
.hero-kana[${attr}] {
  letter-spacing: .1em;
  padding-left: .1em;
  text-wrap: balance;
}
.hero-kana[${attr}] span { display: block; }
.hero-kana[${attr}="${ready}"] {
  pointer-events: auto;
  user-select: all;
  cursor: text;
}
.${p}-signal, .${p}-point i {
  position: absolute;
  width: var(--size, 1.65rem);
  height: var(--size, 1.65rem);
  translate: -50% -50%;
  color: var(--light, #ffe4ad);
  pointer-events: none;
}
.${p}-signal { top: max(5.8rem, 23%); left: 78%; }
.sky-layer > .${p}-signal { opacity: 0; }
.${p}-signal::before, .${p}-point i::before,
.${p}-signal::after, .${p}-point i::after {
  content: "";
  position: absolute;
  inset: 0;
  background: currentColor;
  clip-path: polygon(50% 0,55% 36%,61% 44%,93% 50%,61% 56%,55% 64%,50% 100%,45% 64%,39% 56%,7% 50%,39% 44%,45% 36%);
}
.${p}-signal::after, .${p}-point i::after {
  inset: -130%;
  clip-path: none;
  background: radial-gradient(closest-side, #fff, currentColor 4%, transparent 15%),
              radial-gradient(closest-side, color-mix(in srgb,currentColor 58%,transparent), transparent 78%);
}

/* The sky develops in layers; only the two names and the thread carry ink. */
.${p}-ending {
  position: absolute;
  inset: 0;
  margin: 0;
  isolation: isolate;
  overflow: hidden;
  pointer-events: none;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  font-family: var(--font-prose, sans-serif);
  color: #faf0ff;
  background: #0d091c;
  --horizon: 100%;
  --size: clamp(1.8rem, 4.8vmin, 3.2rem);
}
.${p}-ending::before, .${p}-ending::after {
  content: "";
  position: absolute;
  z-index: -2;
  inset: 0;
  height: var(--horizon);
}
.${p}-ending::before {
  background:
    radial-gradient(ellipse 53% 17% at 53% 94%, #e3a3989c, transparent),
    radial-gradient(ellipse 94% 38% at 56% 97%, #a647818f, transparent),
    radial-gradient(ellipse 58% 57% at 19% 50%, #472360b0, transparent),
    radial-gradient(ellipse 65% 75% at 85% 22%, #212556, transparent),
    linear-gradient(#0d091c, #211237 67%, #69395e);
}
.${p}-ending::after {
  left: -20%;
  right: -20%;
  height: 64%;
  top: calc(var(--horizon) * .41);
  translate: 0 -50%;
  rotate: -16deg;
  background:
    radial-gradient(ellipse 24% 26% at 32% 50%, #ed90bf2b, transparent),
    radial-gradient(ellipse 25% 22% at 70% 48%, #75bdff26, transparent),
    radial-gradient(ellipse 48% 37%, #ad83ff23, transparent);
}
.${p}-sky, .${p}-ridge {
  position: absolute;
  inset: 0;
  width: 100%;
  height: var(--horizon);
  z-index: -1;
}
.${p}-sky path { stroke: #f9edff; stroke-linecap: round; stroke-width: .85; opacity: .47; }
.${p}-sky path:nth-child(2) { stroke-width: 1.35; opacity: .68; }
.${p}-sky path:last-child { stroke-width: 2; stroke: #ffedcf; opacity: .9; }
.${p}-ridge { top: calc(var(--horizon) * .8); height: calc(var(--horizon) * .2 + 1px); fill: #332043; }
.${p}-ridge path:nth-child(2) { fill: #21162f; }
.${p}-ridge path:last-child { fill: #0d091c; }
.${p}-plate {
  position: relative;
  width: min(92vw, 52rem);
  height: clamp(11rem, 32svh, 20rem);
}
.${p}-plate svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.${p}-plate path { fill: none; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.${p}-thread { stroke: #eadbffb5; stroke-width: 1; }
.${p}-beam { stroke: #fff7df; stroke-width: 2.2; opacity: 0; }
.${p}-point {
  position: absolute;
  width: 0;
  height: 0;
  color: var(--light);
}
.${p}-point-1 { left: 22%; top: 56%; --light: #ffdbac; }
.${p}-point-2 { left: 78%; top: 32%; --light: #b7eaff; }
.${p}-point::before, .${p}-point::after {
  content: "";
  position: absolute;
  width: calc(var(--size) * 5);
  height: 1px;
  translate: -50% -50%;
  background: linear-gradient(90deg, transparent, currentColor, transparent);
  opacity: .62;
}
.${p}-point::after {
  height: calc(var(--size) * 5);
  background: radial-gradient(closest-side, currentColor, transparent);
  opacity: .23;
}
.${p}-point span {
  position: absolute;
  top: calc(var(--size) * .7);
  translate: -50% 0;
  width: min(18rem, 39vw);
  text-align: center;
  color: #fff4ff;
  text-shadow: 0 1px 6px #08041d;
  font-size: clamp(.92rem, 2vw, 1.27rem);
  line-height: 1.2;
  overflow-wrap: anywhere;
}
.${p}-point small { color: var(--light); font: 500 .65em var(--font-mono, monospace); letter-spacing: .08em; }
.${p}-ending figcaption {
  margin-top: 1.5rem;
  padding: 0 1rem;
  color: #fff3ec;
  text-align: center;
  text-wrap: balance;
  font-size: clamp(1.24rem, 3.25vw, 2.4rem);
  letter-spacing: -.025em;
  line-height: 1.28;
  font-weight: 560;
}
.${p}-ending figcaption span {
  display: block;
  margin-top: .65em;
  color: #efd7ea;
  font-size: .57em;
  font-weight: 500;
  letter-spacing: .08em;
}
/* Keep the last frame above the open console. Minimize to see the whole print. */
[data-debugging]:not([data-dock-mini]) .${p}-ending {
  --horizon: max(53svh, calc(100svh - 30rem));
  --size: clamp(1.25rem, 3.8vmin, 2.4rem);
  padding-block: min(7svh, 4rem) calc(100svh - var(--horizon));
}
[data-debugging]:not([data-dock-mini]) .${p}-plate { height: clamp(5rem, 21svh, 14rem); }
[data-debugging]:not([data-dock-mini]) .${p}-ending figcaption { margin-top: .65rem; font-size: clamp(1.02rem, 3.1svh, 1.8rem); }
@media (max-height: 540px) {
  .${p}-plate { height: 35svh; }
  [data-debugging]:not([data-dock-mini]) .${p}-ending { padding-top: 2.55rem; }
  [data-debugging]:not([data-dock-mini]) .${p}-plate { height: 15svh; }
  [data-debugging]:not([data-dock-mini]) .${p}-point span { font-size: .74rem; top: .7rem; }
  [data-debugging]:not([data-dock-mini]) .${p}-ending figcaption { font-size: .9rem; margin-top: .5rem; }
  [data-debugging]:not([data-dock-mini]) .${p}-ending figcaption span { display: inline; margin-left: .7em; font-size: .85em; }
  .${p}-ending figcaption span { margin-top: .25em; }
}

@media (prefers-reduced-motion: no-preference) {
  html[data-motion="on"] {
    & .sky-layer > .${p}-signal { animation: ${p}-blink .46s .08s both; }
    & .hero-kana[${attr}="miss"] span { animation: ${p}-develop .38s .46s backwards; }
    & .${p}-ending { animation: ${p}-develop .55s ease-out backwards; }
    & .${p}-point-1 { animation: ${p}-arrive .8s .15s backwards; }
    & .${p}-thread { animation: ${p}-trace 1.15s .6s ease-in-out backwards; }
    & .${p}-beam { animation: ${p}-cross 1.15s .6s ease-in-out; }
    & .${p}-point-2 { animation: ${p}-arrive 1.05s 1.51s backwards; }
    & .${p}-point-2::after { animation: ${p}-bloom 1.25s 1.58s backwards; }
    & .${p}-ending::before, & .${p}-ending::after, & .${p}-sky, & .${p}-ridge { animation: ${p}-develop 1.75s 1.55s ease-out backwards; }
    & .${p}-ending figcaption { animation: ${p}-develop 1.1s 2.33s ease-out backwards; }
    & .${p}-ending figcaption span { animation: ${p}-develop 1s 2.9s ease-out backwards; }
  }
}
@keyframes ${p}-blink {
  0%, 100% { opacity: 0; scale: .2; }
  35% { opacity: 1; scale: 1.2; }
}
@keyframes ${p}-develop { from { opacity: 0; } }
/* Clip in viewport coordinates: normalized dashes repeat on stretched non-scaling strokes. */
@keyframes ${p}-trace { from { clip-path: inset(0 78% 0 0); } to { clip-path: inset(0 21% 0 0); } }
@keyframes ${p}-cross {
  from { clip-path: inset(0 78% 0 17%); opacity: 0; }
  30%, 78% { opacity: 1; }
  to { clip-path: inset(0 22% 0 73%); opacity: 0; }
}
@keyframes ${p}-arrive {
  from { opacity: 0; scale: .75; }
  45% { opacity: 1; scale: 1.08; }
}
@keyframes ${p}-bloom {
  from { opacity: 0; scale: .1; }
  24% { opacity: .48; }
  to { opacity: .23; scale: 1; }
}`
}
