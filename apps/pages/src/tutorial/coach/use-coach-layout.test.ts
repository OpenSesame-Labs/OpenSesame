/** @vitest-environment jsdom */
import { mountGuideTarget } from "@opensesame/app-core/tutorial/registry/targets.js";
import type { GuideTourView } from "@opensesame/guide-runtime";
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { declareConnectionsTutorial } from "../../sections/connections/tutorial.test-support.js";
import { useCoachLayout } from "./use-coach-layout.js";

declareConnectionsTutorial();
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

it("keeps a connector's button clear once the person scrolls to it", () => {
  let nextFrame: FrameRequestCallback = () => {};
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    nextFrame = callback;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {});
  stubPhone();
  vi.stubGlobal("innerWidth", 390);
  vi.stubGlobal("innerHeight", 844);
  const form = document.createElement("form");
  const field = document.createElement("input");
  const button = document.createElement("button");
  form.append(field, button);
  const card = document.createElement("div");
  document.body.append(form, card);
  let fieldTop = -200;
  let buttonTop = 420;
  field.getBoundingClientRect = () => new DOMRect(16, fieldTop, 358, 44);
  button.getBoundingClientRect = () => new DOMRect(16, buttonTop, 44, 44);
  card.getBoundingClientRect = () => new DOMRect(8, 627, 374, 209);
  field.focus();
  const unbind = mountGuideTarget("connections.connect.commit", button);
  const ref = { current: card };
  const tour = {
    kind: "point",
    target: "connections.connect.commit",
    side: "top",
    message: "Connect",
    step: 4,
    count: 5,
    action: true,
    degraded: false,
    canBack: false,
  } satisfies GuideTourView;
  const { result, unmount } = renderHook(() =>
    useCoachLayout(1, tour, ref, false),
  );
  const at = (nextField: number, nextButton: number) => {
    fieldTop = nextField;
    buttonTop = nextButton;
    act(() => nextFrame(0));
    const { placement, hole } = result.current;
    return [placement?.kind === "dock" && placement.edge, hole && hole.top + 6];
  };

  // The step opens on the button, but the caret is in a field above the screen.
  expect(at(-200, 420)).toEqual(["bottom", null]);
  expect(at(370, 1260)).toEqual(["bottom", 370]);
  // At the end of the page the button is where the card was.
  expect(at(-178, 712)).toEqual(["top", 712]);
  expect(at(370, 1260)).toEqual(["bottom", 370]);
  // A field left on screen by the scroll does not hold the card over it.
  expect(at(100, 712)).toEqual(["top", 712]);
  // Typing takes the card off the field again.
  field.value = "a";
  expect(at(100, 712)).toEqual(["bottom", 100]);
  // Scrolling away and back still counts as leaving the field.
  at(140, 752);
  expect(at(100, 712)).toEqual(["top", 712]);
  // Closing the on-screen keyboard brings the button back without a scroll.
  vi.stubGlobal("innerHeight", 480);
  field.value = "ab";
  expect(at(100, 712)).toEqual(["bottom", 100]);
  vi.stubGlobal("innerHeight", 844);
  expect(at(100, 712)).toEqual(["top", 712]);
  // A short form shows both: the card goes above them, not over the button.
  field.value = "abc";
  expect(at(320, 712)).toEqual(["top", 320]);

  unmount();
  unbind();
  form.remove();
  card.remove();
});
