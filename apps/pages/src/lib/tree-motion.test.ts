/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { pageSteps, stepIndex, viewportIndex } from "./tree-motion.js";

function rowAt(top: number, height = 20): HTMLDivElement {
  const row = document.createElement("div");
  Object.defineProperty(row, "offsetTop", { value: top });
  Object.defineProperty(row, "offsetHeight", { value: height });
  return row;
}

function scroller(height: number, scrollTop = 0): HTMLDivElement {
  const el = document.createElement("div");
  Object.defineProperty(el, "clientHeight", { value: height });
  Object.defineProperty(el, "scrollTop", { value: scrollTop });
  return el;
}

describe("stepIndex", () => {
  it("returns nowhere for an empty or negative-length list", () => {
    expect(stepIndex(0, 1, 0)).toBe(-1);
    expect(stepIndex(0, 1, -3)).toBe(-1);
  });

  it("jumps to the ends on infinities", () => {
    expect(stepIndex(2, Number.POSITIVE_INFINITY, 4)).toBe(3);
    expect(stepIndex(2, Number.NEGATIVE_INFINITY, 4)).toBe(0);
    expect(stepIndex(0, Number.POSITIVE_INFINITY, 1)).toBe(0);
  });

  it("a one-row list stays on that row, including a negative delta", () => {
    expect(stepIndex(0, 0, 1)).toBe(0);
    expect(stepIndex(0, -1, 1)).toBe(0);
    expect(stepIndex(0, 4, 1)).toBe(0);
  });

  it("an empty list is nowhere even when the delta would clamp to zero", () => {
    expect(stepIndex(0, -1, 0)).toBe(-1);
    expect(stepIndex(0, Number.NEGATIVE_INFINITY, 0)).toBe(-1);
  });

  it("treats a missing cursor as the first row before applying delta", () => {
    expect(stepIndex(-1, 1, 4)).toBe(1);
    expect(stepIndex(-1, 0, 4)).toBe(0);
    expect(stepIndex(-5, 2, 4)).toBe(2);
  });

  it("clamps past both ends", () => {
    expect(stepIndex(0, -1, 4)).toBe(0);
    expect(stepIndex(0, -10, 4)).toBe(0);
    expect(stepIndex(3, 1, 4)).toBe(3);
    expect(stepIndex(2, 8, 4)).toBe(3);
  });

  it("steps inside the list", () => {
    expect(stepIndex(1, 1, 4)).toBe(2);
    expect(stepIndex(2, -1, 4)).toBe(1);
    expect(stepIndex(0, 0, 4)).toBe(0);
  });
});

describe("pageSteps", () => {
  it("uses the half/full fallbacks when there is no scroller", () => {
    expect(pageSteps(null, true)).toBe(5);
    expect(pageSteps(null, false)).toBe(10);
    expect(pageSteps(null, true, 3)).toBe(3);
    expect(pageSteps(null, false, 7)).toBe(7);
  });

  it("falls back when the scroller has no height", () => {
    expect(pageSteps(scroller(0), true)).toBe(5);
    expect(pageSteps(scroller(0), false)).toBe(10);
  });

  it("falls back when no row is in the scroller to measure", () => {
    expect(pageSteps(scroller(280), false)).toBe(10);
  });

  type Page = [
    height: number,
    rowHeight: number,
    half: number,
    full: number,
    rail?: boolean,
  ];
  const cases = {
    "falls back on a zero-height scroller even when a row is there to measure":
      [0, 28, 5, 10],
    "a 1px scroller with a taller row is a one-row page, not the fallback": [
      1, 28, 1, 1,
    ],
    "measures a 1px row against a tall scroller instead of falling back": [
      20, 1, 10, 19,
    ],
    "measures a role=treeitem row": [280, 28, 5, 9],
    "measures a railtree row when there is no treeitem": [280, 28, 5, 9, true],
    "never returns a zero-sized page when only one row fits": [28, 28, 1, 1],
    "uses two visible rows as a one-row half page and a one-row full page": [
      56, 28, 1, 1,
    ],
  } satisfies Record<string, Page>;
  for (const [title, [height, rowHeight, half, full, rail]] of Object.entries(
    cases,
  )) {
    it(title, () => {
      const el = scroller(height);
      const row = rowAt(0, rowHeight);
      if (rail) row.className = "railtree__row";
      else row.setAttribute("role", "treeitem");
      el.append(row);
      expect(pageSteps(el, true)).toBe(half);
      expect(pageSteps(el, false)).toBe(full);
    });
  }
});

describe("viewportIndex", () => {
  it("returns nowhere for an empty list even with a scroller", () => {
    expect(viewportIndex(null, [], "high")).toBe(-1);
    expect(viewportIndex(scroller(40), [], "low")).toBe(-1);
    expect(viewportIndex(scroller(40), [], "mid")).toBe(-1);
  });

  type WindowCase = [
    scroll: [height: number, top?: number] | null,
    tops: (number | null | undefined)[],
    expected: [high: number, mid: number, low: number],
  ];
  const cases = {
    "picks high, mid and low of the whole list without a viewport": [
      null,
      [0, 0, 0, 0, 0],
      [0, 2, 4],
    ],
    "mid of two rows without a viewport is the first": [
      null,
      [0, 20],
      [0, 0, 1],
    ],
    "a zero-height scroller is the whole list, not a degenerate window": [
      [0, 25],
      [0, 20, 40],
      [0, 1, 2],
    ],
    "picks high, mid and low of three visible rows": [
      [60, 20],
      [0, 20, 40, 60, 80],
      [1, 2, 3],
    ],
    "skips holes in the row list instead of throwing": [
      [40],
      [0, null, undefined, 20],
      [0, 0, 3],
    ],
    "a 1px scroller still windows the first overlapping row": [
      [1],
      [0, 20, 40],
      [0, 0, 0],
    ],
    "falls back to the whole list when the window overlaps no row": [
      [40, 1000],
      [0, 20, 40, 60, 80],
      [0, 2, 4],
    ],
    "a single visible row is high, mid and low": [
      [20, 40],
      [0, 20, 40],
      [2, 2, 2],
    ],
  } satisfies Record<string, WindowCase>;
  for (const [title, [scroll, tops, expected]] of Object.entries(cases)) {
    it(title, () => {
      const el = scroll ? scroller(scroll[0], scroll[1]) : null;
      const rows = tops.map((top) =>
        top === null || top === undefined ? top : rowAt(top),
      );
      const positions = ["high", "mid", "low"] as const;
      expect(positions.map((where) => viewportIndex(el, rows, where))).toEqual(
        expected,
      );
    });
  }
});
