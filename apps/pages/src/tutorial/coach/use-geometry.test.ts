/** @vitest-environment jsdom */

import type { GuideTourView } from "@opensesame/guide-runtime";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  appendNode,
  bindTarget,
  scrollTarget,
  trackRect,
  visualViewport,
} from "./geometry.test-support.js";
import { useCoachLayout } from "./use-coach-layout.js";
import { observeResize, readSafeInsets, useViewport } from "./use-geometry.js";

it("guides recovery from an empty copied password through edit and save", async () => {
  const edit = appendNode("a");
  const save = appendNode("button");
  const pepper = appendNode("div");
  const copy = appendNode("button");
  edit.setAttribute("data-guide-pepper-recovery", "edit");
  save.setAttribute("data-guide-pepper-recovery", "save");
  const unbindEdit = bindTarget("item.edit", edit);
  const tour = {
    kind: "point",
    target: "item.copy-generated",
    side: "bottom",
    message: "Copy the password.",
    step: 8,
    count: 8,
    action: true,
    degraded: true,
    canBack: false,
  } satisfies GuideTourView;
  const { result, rerender } = renderHook(
    ({ enabled }) => useCoachLayout(1, tour, { current: null }, enabled),
    { initialProps: { enabled: true } },
  );
  expect(result.current.target).toBe("item.edit");
  rerender({ enabled: false });
  expect(result.current.target).toBe("item.copy-generated");
  rerender({ enabled: true });
  let unbindSave = () => {};
  let unbindPepper = () => {};
  act(() => {
    unbindEdit();
    save.style.display = "none";
    unbindSave = bindTarget("item.editor.save", save);
    unbindPepper = bindTarget("editor.pepper-options", pepper);
  });
  act(() => {
    save.style.display = "";
    save.setAttribute("data-guide-pepper-recovery", "save");
  });
  await waitFor(() =>
    expect(result.current.target).toBe("editor.pepper-options"),
  );
  act(() => save.removeAttribute("data-guide-pepper-recovery"));
  await waitFor(() => expect(result.current.target).toBe("item.editor.save"));
  act(() => {
    unbindSave();
    unbindPepper();
    bindTarget("item.copy-generated", copy);
  });
  await waitFor(() =>
    expect(result.current.target).toBe("item.copy-generated"),
  );
});

it("defers and coalesces resize measurements and cancels them on cleanup", () => {
  let notify = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        notify = callback;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    const id = ++nextFrame;
    frames.set(id, callback);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const measure = vi.fn();
  const stop = observeResize(document.createElement("p"), measure);

  notify();
  notify();
  expect(measure).not.toHaveBeenCalled();
  expect(frames.size).toBe(1);
  frames.get(nextFrame)?.(0);
  expect(measure).toHaveBeenCalledTimes(1);

  notify();
  stop();
  expect(disconnect).toHaveBeenCalledOnce();
  expect(frames.size).toBe(0);
});

describe("readSafeInsets", () => {
  it("reads the resolved top and bottom insets from a probe", () => {
    // SAFETY: fixture constructed in this test matches the declared contract.
    vi.spyOn(globalThis, "getComputedStyle").mockReturnValue({
      paddingTop: "47px",
      paddingBottom: "34px",
    } as CSSStyleDeclaration);
    const children = [...document.body.children];
    expect(readSafeInsets()).toEqual({ top: 47, bottom: 34 });
    expect([...document.body.children]).toEqual(children);
  });

  it("is zero where env() resolves to nothing", () => {
    // SAFETY: fixture constructed in this test matches the declared contract.
    vi.spyOn(globalThis, "getComputedStyle").mockReturnValue({
      paddingTop: "",
      paddingBottom: "0px",
    } as CSSStyleDeclaration);
    expect(readSafeInsets()).toEqual({ top: 0, bottom: 0 });
  });
});

it("does not highlight a target that remains fully clipped after scrolling", () => {
  const clip = appendNode("div");
  clip.style.overflow = "hidden";
  clip.getBoundingClientRect = () => new DOMRect(0, 0, 200, 30);
  Object.defineProperties(clip, {
    clientWidth: { value: 200 },
    clientHeight: { value: 30 },
  });
  const button = document.createElement("button");
  button.getBoundingClientRect = () => new DOMRect(10, 80, 44, 44);
  button.scrollIntoView = vi.fn();
  clip.append(button);
  expect(trackRect(button).result.current).toBeNull();
});

it("tracks the visual viewport when a mobile keyboard opens or shifts it", () => {
  const viewport = Object.assign(visualViewport(390, 844), { scale: 1 });
  vi.stubGlobal("innerHeight", 844);
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(390);
  const { result } = renderHook(() => useViewport());
  expect(result.current).toMatchObject({
    height: 844,
    width: 390,
    offsetLeft: 0,
    rightOffset: 0,
    offsetTop: 0,
    bottomOffset: 0,
  });
  act(() => {
    viewport.height = 400;
    viewport.offsetTop = 30;
    viewport.dispatchEvent(new Event("resize"));
  });
  expect(result.current).toMatchObject({
    height: 400,
    offsetTop: 30,
    bottomOffset: 414,
  });
  act(() => {
    viewport.offsetTop = 40;
    viewport.dispatchEvent(new Event("scroll"));
  });
  expect(result.current).toMatchObject({ offsetTop: 40, bottomOffset: 404 });
  act(() => {
    viewport.width = 195;
    viewport.scale = 2;
    viewport.offsetLeft = 50;
    viewport.dispatchEvent(new Event("resize"));
  });
  expect(result.current).toMatchObject({
    width: 195,
    scale: 2,
    offsetLeft: 50,
    rightOffset: 145,
  });
  act(() => {
    viewport.offsetLeft = 75;
    viewport.dispatchEvent(new Event("scroll"));
  });
  expect(result.current).toMatchObject({ offsetLeft: 75, rightOffset: 120 });
});

it("scrolls a returning target into view once without following later scrolling", () => {
  const button = appendNode("button");
  const scroll = vi.fn();
  button.scrollIntoView = scroll;
  const { frame, setTarget } = trackRect(null);
  setTarget(button);
  frame();
  expect(scroll).toHaveBeenCalledOnce();
  frame();
  expect(scroll).toHaveBeenCalledOnce();
  setTarget(null);
  frame();
  setTarget(button);
  frame();
  expect(scroll).toHaveBeenCalledTimes(2);
});

it("refits on keyboard reopen after scrolling the coach, but respects page scrolling", () => {
  const viewport = Object.assign(visualViewport(320, 568), { scale: 1 });
  const { node, box, scroll } = scrollTarget("input", {
    top: 300,
    revealTop: 40,
  });
  const coach = appendNode("div");
  coach.className = "coach";
  const { frame } = trackRect(node, "pin");
  function swipe(element: Element) {
    const event = new Event("touchmove", { bubbles: true });
    Object.defineProperty(event, "touches", { value: [{}] });
    act(() => element.dispatchEvent(event));
  }
  function resize(height: number) {
    viewport.height = height;
    act(() => viewport.dispatchEvent(new Event("resize")));
  }
  swipe(coach);
  resize(200);
  frame();
  expect(scroll).toHaveBeenCalledOnce();

  box.top = 300;
  resize(568);
  frame();
  swipe(document.body);
  resize(200);
  frame();
  expect(scroll).toHaveBeenCalledOnce();

  // Opening the keyboard on the field itself asks for the field again.
  resize(568);
  node.focus();
  resize(200);
  frame();
  expect(scroll).toHaveBeenCalledTimes(2);
});

it.each([
  [
    "leaves room for a PIN field after focus moves into the coach",
    120,
    60,
    98,
    1,
  ],
  [
    "does not repeatedly seek impossible clearance in a very short viewport",
    95,
    0,
    0,
    0,
  ],
] as const)("%s", (_name, height, offset, top, calls) => {
  visualViewport(160, height, offset);
  const { node, scroll } = scrollTarget("input", { top });
  trackRect(node, "pin");
  expect(document.activeElement).not.toBe(node);
  expect(scroll).toHaveBeenCalledTimes(calls);
});

it("retries once immediately after a viewport pan, then keeps the retry bounded", () => {
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const viewport = visualViewport(160, 120);
  const { node, scroll } = scrollTarget("input", { top: 98 });
  node.focus();
  const { frame } = trackRect(node, "pin");
  expect(scroll).toHaveBeenCalledOnce();
  viewport.offsetTop = 60;
  for (const time of [16, 32]) {
    act(() => viewport.dispatchEvent(new Event("scroll")));
    now = time;
    frame(now);
    expect(scroll).toHaveBeenCalledTimes(2);
  }
});
