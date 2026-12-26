import { type RefObject, useLayoutEffect, useState } from "react";

/** Fit the animated hero above the form. */
const MAX_EM = 90;
const GAP_WIDE = 34;
const GAP_NARROW = 20;
const NARROW_BP = 1100;
/**
 * Width of mark + `0PEN SESAME` in em — lock-v5.html
 * (`asc*1.25 + gapEm + NL*adv` ≈ 7.78 for OS Logo metrics with `includeMark`).
 */
const WORD_UNITS = 7.78;
/** Narrow pane top padding when no hero is reserved (unlock.css). */
const NARROW_BASE_PAD_TOP = 32;

export type UnlockHeroBox = {
  left: number;
  top: number;
  size: number;
};

/**
 * Reserve the hero's band above the card, or give it back. The pane's sticky
 * brand tools are offset from inside this padding, so they are told its height
 * too (`--unlock-hero-band`): without it they pin that far down the screen, on
 * top of the form, instead of at its edge.
 */
function reserveBand(pane: HTMLElement, height: number | null): void {
  if (height === null) {
    pane.style.paddingTop = "";
    pane.style.removeProperty("--unlock-hero-band");
    return;
  }
  pane.style.paddingTop = `${height}px`;
  pane.style.setProperty("--unlock-hero-band", `${height}px`);
}

function observeHeroLayout(
  pane: HTMLElement,
  card: HTMLElement,
  notes: HTMLElement | null,
  place: () => void,
): () => void {
  let frame = 0;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(place);
  });
  observer.observe(pane);
  observer.observe(card);
  if (notes) observer.observe(notes);
  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
  };
}

/**
 * Place the unlock CipherWordmark as a hero above the card. The wordmark shares
 * the left edge of the form at every width.
 * On wide, clamps to the left column so the hero never touches the notes
 * divider (margin ≥ {@link COL_MARGIN}). On narrow, grows the pane's top
 * padding so the hero sits on its own row above the brand tools.
 */
export function useUnlockHeroLayout(
  paneRef: RefObject<HTMLElement | null>,
  cardRef: RefObject<HTMLElement | null>,
  notesRef: RefObject<HTMLElement | null>,
): UnlockHeroBox {
  const [box, setBox] = useState<UnlockHeroBox>({
    left: 40,
    top: 24,
    size: 56,
  });

  useLayoutEffect(() => {
    const pane = paneRef.current;
    const card = cardRef.current;
    if (!pane || !card) return;

    const place = () => {
      const pr = pane.getBoundingClientRect();
      const narrow = pr.width < NARROW_BP;
      const gap = narrow ? GAP_NARROW : GAP_WIDE;

      // First pass: size from current card width (before padding nudge).
      let cr = card.getBoundingClientRect();
      let cardX = cr.left - pr.left;
      // Keep the left edge and width of the brand aligned with the form.
      const size = Math.min(MAX_EM, cr.width / WORD_UNITS);
      // Canvas plate height ≈ 1.25 * asc * em (asc < 1 for OS Logo); 1.05 covers
      // pad + measured glyph box without oversizing the reserved band.
      const height = size * 1.05;

      if (narrow) {
        // Reserve a band above the card for the hero (prototype paddingTop).
        reserveBand(pane, NARROW_BASE_PAD_TOP + height + gap);
        const pr2 = pane.getBoundingClientRect();
        cr = card.getBoundingClientRect();
        cardX = cr.left - pr2.left;
        const cardY = cr.top - pr2.top;
        const left = cardX;
        const top = Math.max(8, cardY - gap - height);
        setBox({ left, top, size });
        return;
      }

      reserveBand(pane, null);
      const cardY = cr.top - pr.top;
      const left = cardX;
      const top = Math.max(
        8,
        Math.min(pr.height * 0.158, cardY - gap - height),
      );
      setBox({ left, top, size });
    };

    place();
    if (globalThis.ResizeObserver === undefined) {
      return () => {
        reserveBand(pane, null);
      };
    }
    const stop = observeHeroLayout(pane, card, notesRef.current, place);
    return () => {
      stop();
      reserveBand(pane, null);
    };
  }, [paneRef, cardRef, notesRef]);

  return box;
}
