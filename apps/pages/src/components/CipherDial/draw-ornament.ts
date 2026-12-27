import { strokeCircle, strokeRadialTicks } from "./canvas-primitives.js";
import { OUTER_BEZEL_CLEARANCE } from "./constants.js";
import type { DialLayout } from "./layout-types.js";
import { drawOrnamentHub } from "./ornament-inner.js";
import { drawOrnamentInnerRings } from "./ornament-rings.js";

export function drawOrnament(
  g: CanvasRenderingContext2D,
  layout: DialLayout,
  ink: [number, number, number],
): void {
  const { cx, cy, R0, dr, outer: RO } = layout;
  drawOrnamentHub(g, cx, cy, R0, ink);
  drawOrnamentInnerRings(g, cx, cy, R0, dr, ink);
  const rb = RO + dr * 0.6;
  drawOrnamentOuterScale(g, cx, cy, rb, ink);
}

/** Smooth enclosing circles and fine ticks, without a compass scale or teeth. */
export function drawOrnamentOuterScale(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rb: number,
  ink: [number, number, number],
): void {
  strokeCircle(g, cx, cy, rb, 0.12, 1, ink);
  strokeCircle(g, cx, cy, rb + 3, 0.07, 1, ink);
  strokeRadialTicks({
    g,
    cx,
    cy,
    r: rb + 3,
    n: 360,
    L: 3,
    al: 0.08,
    ink,
    every: 5,
    Lmaj: 6,
  });
  strokeCircle(g, cx, cy, rb + OUTER_BEZEL_CLEARANCE, 0.1, 1, ink);
}
