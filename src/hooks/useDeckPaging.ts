import { useEffect } from "react";
import { useMotion } from "@/hooks/useMotion";
import { flyToSection } from "@/sections/projectStarFlight";
import { enableDeckSnap } from "./deckSnap";
import { useMediaQuery } from "./useMediaQuery";

export function useDeckPaging(enabled = true) {
  const { motionOn } = useMotion();
  const finePointer = useMediaQuery("(pointer: fine)");

  useEffect(() => {
    if (enabled && motionOn && finePointer) return enableDeckSnap();
  }, [enabled, motionOn, finePointer]);

  useEffect(() => {
    // Initial fragments can arrive before the SPA has mounted the document.
    const target = document.getElementById(location.hash.slice(1));
    if (target?.matches("#sky,.deck-panel") && !window.scrollY)
      target.scrollIntoView({ behavior: "instant" });
  }, []);

  useEffect(() => {
    let reset: (() => void) | undefined;
    let focusFrame = 0;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element).closest?.<HTMLAnchorElement>('a[href^="#"]');
      if (!a || a.target || a.hasAttribute("download")) return;
      const panel = document.getElementById(a.hash.slice(1));
      if (!panel?.matches("#sky,.deck-panel")) return;

      reset?.();
      if (enabled && motionOn) reset = flyToSection(a, panel);
      // Preserve native hash, back/forward and scroll interruption except on
      // shared versions, where the URL fragment belongs to the editor.
      if (location.hash.startsWith("#remix=")) {
        e.preventDefault();
        panel.scrollIntoView();
      }
      cancelAnimationFrame(focusFrame);
      focusFrame = requestAnimationFrame(() => {
        const title = panel.querySelector<HTMLElement>("h1,h2");
        if (!title) return;
        title.tabIndex = -1;
        title.focus({preventScroll:true});
      });
    };
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      cancelAnimationFrame(focusFrame);
      reset?.();
    };
  }, [motionOn, enabled]);
}
