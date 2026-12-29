import { RING_FONT } from "./constants.js";
import { inkAlpha } from "./ink.js";
import type { RingSpec } from "./layout-types.js";

function inkKey(ink: [number, number, number]): string {
  return `${ink[0]},${ink[1]},${ink[2]}`;
}

export function ensureRingAtlas(
  q: RingSpec,
  ink: [number, number, number],
  dpr: number,
): void {
  const key = inkKey(ink);
  if (q.atlas?.dpr === dpr && q.atlasInk === key) return;
  const box = Math.ceil(q.fs * 1.3);
  const cell = Math.ceil(box * dpr);
  // Pack a ring into one backing store. A transparent pixel on each side
  // keeps neighbouring glyphs out of rotated, filtered draws.
  const glyphs = new Set(q.cipher);
  const sheet = document.createElement("canvas");
  sheet.width = (cell + 2) * glyphs.size;
  sheet.height = cell;
  const offsets = new Map<string, number>();
  const x = sheet.getContext("2d");
  if (!x) {
    q.atlas = undefined;
    return;
  }
  x.scale(dpr, dpr);
  x.font = `${q.fs}px ${RING_FONT}`;
  x.textAlign = "center";
  x.textBaseline = "middle";
  x.fillStyle = inkAlpha(ink, q.alpha);
  for (const ch of glyphs) {
    const left = offsets.size * (cell + 2) + 1;
    offsets.set(ch, left);
    x.fillText(ch, left / dpr + box / 2, box / 2);
  }
  q.atlas = { sheet, offsets, cell, dpr };
  q.atlasInk = key;
}
