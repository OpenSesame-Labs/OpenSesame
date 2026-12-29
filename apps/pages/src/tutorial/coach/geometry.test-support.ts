import { act, renderHook } from "@testing-library/react";
import { onTestFinished, vi } from "vitest";
import { useLiveRect } from "./use-geometry.js";

export function manualFrames() {
  let nextFrame: FrameRequestCallback = () => {};
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    nextFrame = callback;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {});
  return (time = 0) => act(() => nextFrame(time));
}

export function visualViewport(width: number, height: number, offsetTop = 0) {
  const viewport = Object.assign(new EventTarget(), {
    width,
    height,
    offsetLeft: 0,
    offsetTop,
  });
  vi.stubGlobal("visualViewport", viewport);
  return viewport;
}

type TargetBox = {
  top: number;
  left?: number;
  width?: number;
  height?: number;
  revealTop?: number;
  revealAfter?: number;
};

export function scrollTarget(kind: "button" | "input", box: TargetBox) {
  const node = document.createElement(kind);
  const {
    left = 10,
    width = 100,
    height = 44,
    revealTop,
    revealAfter = 1,
  } = box;
  node.getBoundingClientRect = () => new DOMRect(left, box.top, width, height);
  const scroll = vi.fn(() => {
    if (revealTop !== undefined && scroll.mock.calls.length >= revealAfter)
      box.top = revealTop;
  });
  node.scrollIntoView = scroll;
  document.body.append(node);
  onTestFinished(() => node.remove());
  return { node, box, scroll };
}

export function trackRect(target: HTMLElement | null, step = "step") {
  const frame = manualFrames();
  const { rerender } = renderHook(
    (key: string) => useLiveRect(() => target, key),
    { initialProps: step },
  );
  return {
    frame,
    rerender,
    setTarget(next: HTMLElement | null) {
      target = next;
    },
  };
}
