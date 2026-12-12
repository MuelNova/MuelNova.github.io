import { useEffect, useRef, type RefObject } from "react";
import type { SiteFrame } from "@/homeboot/siteFrame";
import { useMotion } from "./useMotion";

// Compare published data, not DOM mutations: scrolling, animation and shell
// output shouldn't flash the page. Never move focus away from the console.
export function useLiveFeedback(root: RefObject<HTMLElement | null>, page: SiteFrame | null, source: string) {
  const previous = useRef<SiteFrame | null>(null);
  const { motionOn } = useMotion();
  useEffect(() => {
    const before = previous.current;
    previous.current = page;
    if (!motionOn || source !== "memory" || !page || !before || before === page) return;

    const pulse = (selector: string) => {
      root.current?.querySelector<HTMLElement>(selector)?.animate?.([
        { outline: "2px solid var(--cyan)", outlineOffset: "2px" },
        { outline: "2px solid transparent", outlineOffset: "9px" },
      ], { duration: 750, easing: "ease-out" });
    };
    if (before.title !== page.title) pulse("#sky h1");
    if (before.subtitle !== page.subtitle) pulse(".remix-subtitle");
    if (before.tagline !== page.tagline) pulse(".remix-subtitle + p");
    if (before.cvTitle !== page.cvTitle) pulse("#cv-title");
    if (before.cvText !== page.cvText || before.cvMarkdown !== page.cvMarkdown) pulse("#cv-panel");
    page.projects.forEach((project, index) => {
      if (JSON.stringify(before.projects[index]) !== JSON.stringify(project))
        pulse(`[data-project-index="${index}"]`);
    });
    for (const key of ["about", "skills", "milestones", "interests", "socials"] as const) {
      if (JSON.stringify(before[key]) !== JSON.stringify(page[key])) {
        const id = key === "socials" ? "contact" : key === "milestones" || key === "interests" ? "journey" : key;
        pulse(`#${id}-title`);
      }
    }
  }, [root, page, source, motionOn]);
}
