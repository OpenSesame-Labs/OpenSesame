import { type RefObject, useEffect } from "react";

export function useDialResize(
  paneRef: RefObject<HTMLElement | null>,
  cardRef: RefObject<HTMLElement | null>,
  notesRef: RefObject<HTMLElement | null>,
  relayout: () => void,
  animated: boolean,
): void {
  useEffect(() => {
    const pane = paneRef.current;
    if (!pane) return;

    const cleanups: Array<() => void> = [];

    if ("ResizeObserver" in globalThis) {
      // Static dials use the initial observer delivery. The animated version
      // needs its layout synchronously if it mounts during alignment.
      if (animated) relayout();
      const ro = new ResizeObserver(() => relayout());
      ro.observe(pane);
      if (cardRef.current) ro.observe(cardRef.current);
      if (notesRef.current) ro.observe(notesRef.current);
      cleanups.push(() => ro.disconnect());
    } else {
      relayout();
      const onResize = () => relayout();
      window.addEventListener("resize", onResize);
      cleanups.push(() => window.removeEventListener("resize", onResize));
    }

    // Theme flips change --ink without a resize; rebake ring atlases.
    if ("MutationObserver" in globalThis) {
      const mo = new MutationObserver(() => relayout());
      mo.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-theme", "class"],
      });
      cleanups.push(() => mo.disconnect());
    }

    return () => {
      for (const stop of cleanups) stop();
    };
  }, [animated, cardRef, notesRef, paneRef, relayout]);
}
