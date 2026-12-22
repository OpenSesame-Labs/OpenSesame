/** @vitest-environment jsdom */
import { mountGuideTarget } from "@opensesame/app-core/tutorial/registry/targets.js";
import type { GuideTourView } from "@opensesame/guide-runtime";
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useCoachLayout } from "./use-coach-layout.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A `matchMedia` that answers the phone layout query and nothing else. */
function stubPhone(): void {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: /max-width: 900px/.test(query),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
}

it("publishes how far up a bottom-docked card reaches, and only while it is there", () => {
  let nextFrame: FrameRequestCallback = () => {};
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    nextFrame = callback;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {});
  stubPhone();
  vi.stubGlobal("innerWidth", 390);
  vi.stubGlobal("innerHeight", 844);
  const button = document.createElement("button");
  let top = 60;
  button.getBoundingClientRect = () => new DOMRect(20, top, 44, 44);
  document.body.append(button);
  const card = document.createElement("div");
  card.getBoundingClientRect = () => new DOMRect(0, 700, 374, 80);
  document.body.append(card);
  const unbind = mountGuideTarget("item.edit", button);
  const ref = { current: card };
  const tour = {
    kind: "point",
    target: "item.edit",
    side: "top",
    message: "Edit",
    step: 1,
    count: 3,
    action: true,
    degraded: false,
    canBack: false,
  } satisfies GuideTourView;
  const { result, unmount } = renderHook(() =>
    useCoachLayout(1, tour, ref, false),
  );
  const published = () =>
    document.documentElement.style.getPropertyValue("--coach-dock-end");

  // A control high on the screen docks the card to the bottom edge: the
  // toast stack reads the card's height to stack above the sheet, so an
  // offer's keys are never hidden under it.
  act(() => nextFrame(0));
  expect(result.current.placement).toEqual({ kind: "dock", edge: "bottom" });
  expect(published()).toBe("80px");

  // A control low on the screen docks the card to the top: the bottom edge
  // is nobody's, and the block that lives there stands where it always did.
  top = 760;
  act(() => nextFrame(0));
  expect(result.current.placement).toEqual({ kind: "dock", edge: "top" });
  expect(published()).toBe("");

  // Back at the bottom edge, and the value leaves with the card.
  top = 60;
  act(() => nextFrame(0));
  expect(published()).toBe("80px");
  unmount();
  expect(published()).toBe("");
  unbind();
  button.remove();
  card.remove();
});
