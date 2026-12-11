import { heroRole } from "../data/content.ts";

export const PATH = Object.freeze({
  subtitle: "/site/hero/subtitle.txt",
  phase: "/site/sky/phase.txt",
  seed: "/site/sky/seed.txt",
  stars: "/site/sky/stars.json",
  order: "/site/projects/order.txt",
  html: "/site/card/index.html",
  css: "/site/card/style.css",
} as const);

export type RemixPath = (typeof PATH)[keyof typeof PATH];
export const randomRemixSeed = () => Math.floor(Math.random() * 0x1_0000_0000);

export function defaultRemixView(seed = randomRemixSeed()) {
  return {
    subtitle: heroRole,
    phase: "auto" as const,
    seed,
    stars: [],
    order: "main-first" as const,
    html: "<article>\n  <small>YOUR SLOT</small>\n  <h2>Hello, sky.</h2>\n  <p>这张卡片留给你。</p>\n</article>",
    css: "article { padding: 1.25rem; color: #d6fbef; }\nh2 { font-size: 2rem; }",
  };
}
