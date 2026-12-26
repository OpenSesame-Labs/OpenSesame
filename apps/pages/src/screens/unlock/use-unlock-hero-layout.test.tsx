/** @vitest-environment jsdom */
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useUnlockHeroLayout } from "./use-unlock-hero-layout.js";

function element(left: number, top: number, width: number, height: number) {
  const node = document.createElement("div");
  // SAFETY: the hook reads only the box edges and size, which this fixture rect sets; it never calls toJSON or reads x and y.
  node.getBoundingClientRect = () =>
    ({
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
    }) as DOMRect;
  return { current: node };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("aligns the wide hero to the form while clearing the divider", () => {
  vi.stubGlobal("ResizeObserver", undefined);
  const pane = element(0, 0, 1663, 946);
  const card = element(293, 286, 352, 430);
  const notes = element(831.5, 0, 831.5, 946);
  const { result } = renderHook(() => useUnlockHeroLayout(pane, card, notes));
  const hero = result.current;
  expect(hero.left).toBe(card.current.getBoundingClientRect().left);
  expect(hero.size * 7.78).toBeCloseTo(
    card.current.getBoundingClientRect().width,
  );
  expect(hero.left + hero.size * 7.78).toBeLessThanOrEqual(831.5 - 24);
  expect(hero.top + hero.size * 1.05).toBeLessThan(
    card.current.getBoundingClientRect().top,
  );
});

it("reserves a separate hero band on a phone and fits within the form gutter", () => {
  vi.stubGlobal("ResizeObserver", undefined);
  const pane = element(0, 0, 320, 568);
  const card = element(20, 120, 280, 430);
  const notes = element(20, 570, 280, 120);
  const { result, unmount } = renderHook(() =>
    useUnlockHeroLayout(pane, card, notes),
  );
  const hero = result.current;
  expect(hero.left).toBe(20);
  expect(hero.left + hero.size * 7.78).toBeLessThanOrEqual(300);
  expect(hero.top + hero.size * 1.05).toBeLessThanOrEqual(100);
  const { style } = pane.current;
  expect(Number.parseFloat(style.paddingTop)).toBeGreaterThan(80);
  // The sticky tools row takes this off its offset, so the two must agree.
  expect(
    Number.parseFloat(style.getPropertyValue("--unlock-hero-band")),
  ).toBeCloseTo(Number.parseFloat(style.paddingTop), 2);
  unmount();
  expect(style.paddingTop).toBe("");
  expect(style.getPropertyValue("--unlock-hero-band")).toBe("");
});
