import { DISPLAY_WORD } from "../CipherWordmark/cipher.js";

export const PLAIN = DISPLAY_WORD.replace(/ /g, "");
export const LETTERS = DISPLAY_WORD.split("");
export const RING_COUNT = LETTERS.length;
/** Stable canvas keys for the fixed ring stack (order never changes). */
export const RING_KEYS = LETTERS.map(
  (glyph, slot) => `cipher-ring:${glyph}:${String(slot)}`,
);

export const B64 =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export const RING_CIPHER = "0123456789ABCDEF";

export const RING_FONT = "var(--mono)";
export const TAU = Math.PI * 2;
/** Clearance from the outer tick track to its smooth enclosing hairline. */
export const OUTER_BEZEL_CLEARANCE = 16;

export const T_CLICK_MS = 540;
export const T_OPEN_MS = 660;
export const T_END_MS = 1160;

export const WEIGHTS = [
  1, 0.8, 1.12, 0.88, 1.04, 0.78, 1.16, 0.86, 1, 0.82, 1.1,
];
