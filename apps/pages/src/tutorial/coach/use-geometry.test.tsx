/** @vitest-environment jsdom */
import { mountGuideTarget } from "@opensesame/app-core/tutorial/registry/targets.js";
import type { GuideTourView } from "@opensesame/guide-runtime";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import {
  manualFrames,
  scrollTarget,
  trackRect,
  visualViewport,
} from "./geometry.test-support.js";
import { useCoachLayout } from "./use-coach-layout.js";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("probes and places through one coordinate story when pinch zoom offsets the visual viewport", () => {
  const frame = manualFrames();
  // A pinch-zoomed phone: the visual viewport shows [60,540]x[120,920] of
  // the layout viewport, so its offset from the layout origin is non-zero.
  const viewport = Object.assign(new EventTarget(), {
    width: 480,
    height: 800,
    scale: 2,
    offsetLeft: 60,
    offsetTop: 120,
  });
  vi.stubGlobal("visualViewport", viewport);
  vi.stubGlobal("innerWidth", 540);
  vi.stubGlobal("innerHeight", 920);
  const button = document.createElement("button");
  button.getBoundingClientRect = () => new DOMRect(100, 200, 120, 60);
  document.body.append(button);
  const card = document.createElement("div");
  card.getBoundingClientRect = () => new DOMRect(0, 0, 200, 80);
  document.body.append(card);
  // jsdom ships no hit testing; stand in for it and record the coordinates
  // it is asked about, so the probe's coordinate space is the assertion.
  const prior = document.elementsFromPoint;
  const probed: Array<[number, number]> = [];
  // The original is restored before the test ends.
  // SAFETY: the double implements elementsFromPoint's same (x, y) => Element[] contract.
  document.elementsFromPoint = ((x: number, y: number) => {
    probed.push([x, y]);
    return [button];
  }) as typeof document.elementsFromPoint;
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

  frame();

  // The probe asks in the layout viewport's client coordinates — the space
  // `getBoundingClientRect` and pointer `clientX`/`clientY` report — with
  // no offset added or removed: the rect's centre is (160, 230) there.
  expect(probed.some(([x, y]) => x === 160 && y === 230)).toBe(true);
  expect(probed.length).toBeGreaterThan(0);
  // The hole stays in the same layout coordinates the rect was read in.
  expect(result.current.hole).toEqual({
    left: 94,
    top: 194,
    width: 132,
    height: 72,
  });
  // The card was placed against the visual viewport's frame — target at
  // (34,74) padded, card below it at (12,160) there — and carried back to
  // the layout frame the fixed-positioned card is drawn in.
  expect(result.current.placement).toEqual({
    kind: "anchored",
    left: 72,
    top: 280,
    facing: "top",
    notch: 88,
  });
  unmount();
  unbind();
  document.elementsFromPoint = prior;
  button.remove();
  card.remove();
});

it("reveals a clipped target after a resize without following later scrolling", () => {
  vi.stubGlobal("innerWidth", 400);
  vi.stubGlobal("innerHeight", 300);
  const { node, box, scroll } = scrollTarget("button", {
    top: 100,
    height: 60,
    revealTop: 20,
  });
  const { frame } = trackRect(node);

  vi.stubGlobal("innerHeight", 120);
  act(() => window.dispatchEvent(new Event("resize")));
  frame();
  expect(scroll).toHaveBeenCalledOnce();
  for (let i = 0; i < 16; i += 1) frame();
  act(() => window.dispatchEvent(new WheelEvent("wheel")));
  box.top = 100;
  frame();
  expect(scroll).toHaveBeenCalledOnce();
});

function phoneButton(top: number, revealAfter = 1, step = "step") {
  vi.stubGlobal("innerWidth", 320);
  vi.stubGlobal("innerHeight", 568);
  const target = scrollTarget("button", {
    top,
    revealTop: 200,
    revealAfter,
  });
  return { ...target, ...trackRect(target.node, step) };
}

it("repairs a late layout reset until the person scrolls", () => {
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const { box, scroll, frame } = phoneButton(200);
  const tick = () => {
    now += 20;
    frame(now);
  };
  for (let i = 0; i < 20; i += 1) tick();
  now = 5000;
  const pinch = new Event("touchmove");
  Object.defineProperty(pinch, "touches", { value: [{}, {}] });
  act(() => window.dispatchEvent(pinch));
  act(() => window.dispatchEvent(new WheelEvent("wheel", { ctrlKey: true })));
  box.top = 600;
  tick();
  expect(scroll).toHaveBeenCalledOnce();
  act(() => window.dispatchEvent(new TouchEvent("touchmove")));
  box.top = 600;
  tick();
  expect(scroll).toHaveBeenCalledOnce();
});

it("retries at a bounded rate when layout ignores earlier reveal requests", () => {
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const { scroll, frame } = phoneButton(600, 3);
  expect(scroll).toHaveBeenCalledOnce();
  for (const [time, calls] of [
    [249, 1],
    [250, 2],
    [500, 3],
    [750, 3],
  ] as const) {
    now = time;
    frame(time);
    expect(scroll).toHaveBeenCalledTimes(calls);
  }
});

it("switches semantic recovery targets even when their bounds are identical", async () => {
  const box = () => new DOMRect(20, 20, 44, 44);
  const makeTarget = () => {
    const node = document.createElement("button");
    node.getBoundingClientRect = box;
    document.body.append(node);
    return node;
  };
  const edit = makeTarget();
  edit.setAttribute("data-guide-pepper-recovery", "edit");
  const unbindEdit = mountGuideTarget("item.edit", edit);
  const tour = {
    kind: "point",
    target: "item.editor.save",
    side: "top",
    message: "Save",
    step: 6,
    count: 8,
    action: true,
    degraded: false,
    canBack: true,
  } satisfies GuideTourView;
  const card = { current: null };
  const { result, rerender, unmount } = renderHook(
    ({ enabled }) => useCoachLayout(1, tour, card, enabled),
    { initialProps: { enabled: true } },
  );
  expect(result.current.target).toBe("item.edit");
  rerender({ enabled: false });
  expect(result.current.target).toBe("item.editor.save");
  rerender({ enabled: true });
  const save = makeTarget();
  save.setAttribute("data-guide-pepper-recovery", "save");
  const options = makeTarget();
  const pepper = makeTarget();
  let unbindSave = () => {};
  let unbindOptions = () => {};
  let unbindPepper = () => {};
  act(() => {
    unbindEdit();
    unbindSave = mountGuideTarget("item.editor.save", save);
    unbindOptions = mountGuideTarget("editor.password-options", options);
  });
  await waitFor(() =>
    expect(result.current.target).toBe("editor.password-options"),
  );
  act(() => {
    unbindPepper = mountGuideTarget("editor.pepper-options", pepper);
  });
  await waitFor(() =>
    expect(result.current.target).toBe("editor.pepper-options"),
  );
  act(() => save.removeAttribute("data-guide-pepper-recovery"));
  await waitFor(() => expect(result.current.target).toBe("item.editor.save"));
  unmount();
  unbindSave();
  unbindOptions();
  const generate = makeTarget();
  generate.setAttribute("data-guide-pepper-recovery", "generate");
  const unbindGenerate = mountGuideTarget("editor.generate-password", generate);
  const generation = renderHook(() =>
    useCoachLayout(
      2,
      { ...tour, target: "editor.generate-password" },
      card,
      true,
    ),
  );
  expect(generation.result.current.target).toBe("editor.pepper-options");
  act(() => generate.removeAttribute("data-guide-pepper-recovery"));
  await waitFor(() =>
    expect(generation.result.current.target).toBe("editor.generate-password"),
  );
  generation.unmount();
  unbindGenerate();
  unbindPepper();
  for (const node of [edit, save, options, pepper, generate]) node.remove();
});

it.each(["wheel", "touch", "drag", "keyboard", "tab", "other field"])(
  "respects %s scrolling and resumes for a reopened target or a new step",
  (intent) => {
    const { node, box, scroll, frame, rerender, setTarget } = phoneButton(
      200,
      1,
      "one",
    );
    const other = document.createElement("input");
    const coach = document.createElement("div");
    coach.className = "coach";
    document.body.append(other, coach);
    onTestFinished(() => {
      other.remove();
      coach.remove();
    });
    const move = () =>
      act(() => {
        if (intent === "wheel") window.dispatchEvent(new WheelEvent("wheel"));
        else if (intent === "touch")
          window.dispatchEvent(new TouchEvent("touchmove"));
        else if (intent === "drag") {
          const event = new Event("pointermove", { bubbles: true });
          Object.assign(event, { pointerType: "mouse", buttons: 1 });
          window.dispatchEvent(event);
        } else if (intent === "other field") {
          other.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        } else {
          const key = intent === "tab" ? "Tab" : "PageDown";
          (intent === "tab" ? coach : document.body).dispatchEvent(
            new KeyboardEvent("keydown", { key, bubbles: true }),
          );
        }
      });
    move();
    box.top = 600;
    frame();
    expect(scroll).not.toHaveBeenCalled();
    setTarget(null);
    frame();
    setTarget(node);
    frame();
    expect(scroll).toHaveBeenCalledOnce();
    move();
    box.top = 600;
    frame();
    expect(scroll).toHaveBeenCalledOnce();
    rerender("two");
    frame();
    expect(scroll).toHaveBeenCalledTimes(2);
  },
);

it.each([
  ["leave little room", 38],
  ["cut it off", 96],
])(
  "moves a focused field to the edge when zoom and the keyboard %s",
  (_why, start) => {
    visualViewport(160, 120);
    const {
      node: field,
      box,
      scroll,
    } = scrollTarget("input", {
      top: start,
      left: 0,
      width: 280,
      revealTop: 0,
    });
    field.focus();
    const { frame } = trackRect(field);
    expect(scroll).toHaveBeenCalledWith({
      block: "start",
      inline: "nearest",
      behavior: "auto",
    });
    frame();
    expect(scroll).toHaveBeenCalledOnce();
    act(() => field.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    box.top = 600;
    frame();
    expect(scroll).toHaveBeenCalledTimes(2);
  },
);
