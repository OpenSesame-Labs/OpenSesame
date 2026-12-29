import { mountGuideTarget } from "@opensesame/app-core/tutorial/registry/targets.js";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, onTestFinished, vi } from "vitest";
import { useLiveRect } from "./use-geometry.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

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

export function appendNode<K extends keyof HTMLElementTagNameMap>(tag: K) {
  const node = document.createElement(tag);
  document.body.append(node);
  onTestFinished(() => node.remove());
  return node;
}

// Some cases detach a target mid-step. The registry permits a second unbind.
export function bindTarget(...args: Parameters<typeof mountGuideTarget>) {
  const unbind = mountGuideTarget(...args);
  onTestFinished(unbind);
  return unbind;
}

export function scrollTarget(kind: "button" | "input", box: TargetBox) {
  const node = appendNode(kind);
  const { left = 10, width = 100, height = 44 } = box;
  const { revealTop, revealAfter = 1 } = box;
  node.getBoundingClientRect = () => new DOMRect(left, box.top, width, height);
  const scroll = vi.fn(() => {
    if (revealTop !== undefined && scroll.mock.calls.length >= revealAfter)
      box.top = revealTop;
  });
  node.scrollIntoView = scroll;
  return { node, box, scroll };
}

export function trackRect(target: HTMLElement | null, step = "step") {
  const frame = manualFrames();
  const { result, rerender } = renderHook(
    (key: string) => useLiveRect(() => target, key),
    { initialProps: step },
  );
  return {
    frame,
    result,
    rerender,
    setTarget(next: HTMLElement | null) {
      target = next;
    },
  };
}
