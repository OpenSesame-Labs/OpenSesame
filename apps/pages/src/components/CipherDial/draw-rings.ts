export { drawOverlay };

import { drawCipherRingGlyphs } from "./draw-cipher-glyphs.js";
import { drawOverlay } from "./draw-overlay-index.js";
import { drawTickRingGlyphs } from "./draw-tick-ring.js";
import type { DialLayout, RingSpec } from "./layout-types.js";

/** Limit the combined backing stores of the dial's overlapping phone layers. */
export function dialPixelRatio(narrow: boolean): number {
  const ratio = window.devicePixelRatio || 1;
  return narrow ? Math.min(1.5, ratio) : ratio;
}

export function paintRingLayer(
  g: CanvasRenderingContext2D,
  layout: DialLayout,
  q: RingSpec,
  k: number,
  ink: [number, number, number],
  dpr: number,
): void {
  if (!g) return;
  drawRingGlyphs(g, layout, q, k, ink, dpr);
  q.lastK = k;
}

export function drawRingGlyphs(
  g: CanvasRenderingContext2D,
  layout: DialLayout,
  q: RingSpec,
  k: number,
  ink: [number, number, number],
  dpr: number,
): void {
  g.setTransform(dpr, 0, 0, dpr, -q.bx0 * dpr, -q.by0 * dpr);
  g.clearRect(q.bx0, q.by0, q.bx1 - q.bx0, q.by1 - q.by0);
  if (q.isTick) {
    drawTickRingGlyphs(g, layout, q, k, ink);
    return;
  }
  drawCipherRingGlyphs(g, layout, q, k, ink, dpr);
}

export function paintDialStaticFrame(input: {
  layout: DialLayout;
  rings: RingSpec[];
  lit: number;
  ink: [number, number, number];
  ringCanvasRefs: Map<number, HTMLCanvasElement>;
  overlay: HTMLCanvasElement | null;
  /** Only the animation hook may reuse pixels. Layout resets the bitmaps. */
  reuseRings?: boolean;
}): void {
  const { layout, rings, lit, ink, ringCanvasRefs, overlay } = input;
  const d = dialPixelRatio(layout.narrow);
  for (const q of rings) {
    // Illumination belongs to the overlay. Keep the phone's static glyphs.
    if (input.reuseRings && q.lastK === q.to) continue;
    const cv = ringCanvasRefs.get(q.i);
    const g = cv?.getContext("2d");
    if (g) paintRingLayer(g, layout, q, q.to, ink, d);
  }
  const og = overlay?.getContext("2d");
  if (og) drawOverlay(og, layout, rings, lit, ink, d);
}
