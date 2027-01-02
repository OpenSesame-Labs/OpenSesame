/** @vitest-environment jsdom */
import { CONNECTIONS_TARGETS } from "@opensesame/app-core/tutorial/registry/connections-catalog.js";
import type { GuideTourView } from "@opensesame/guide-runtime";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "vitest";
import { stubScreen } from "../../lib/use-narrow.test-support.js";
import { declareTutorialForTest } from "../../modules/tutorial-test-realm.js";
import {
  appendNode,
  bindTarget,
  manualFrames,
  scrollTarget,
  trackRect,
  visualViewport,
} from "./geometry.test-support.js";
import { useCoachLayout } from "./use-coach-layout.js";

const editStep = {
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

function layout(
  button: HTMLButtonElement,
  card: HTMLDivElement,
  step: GuideTourView & { target: string } = editStep,
) {
  bindTarget(step.target, button);
  const ref = { current: card };
  return renderHook(() => useCoachLayout(1, step, ref, false));
}

it("probes and places through one coordinate story when pinch zoom offsets the visual viewport", () => {
  const frame = manualFrames();
  // A pinch-zoomed phone: the visual viewport shows [60,540]x[120,920] of
  // the layout viewport, so its offset from the layout origin is non-zero.
  Object.assign(visualViewport(480, 800, 120), { scale: 2, offsetLeft: 60 });
  vi.stubGlobal("innerWidth", 540);
  vi.stubGlobal("innerHeight", 920);
  const button = appendNode("button");
  button.getBoundingClientRect = () => new DOMRect(100, 200, 120, 60);
  const card = appendNode("div");
  card.getBoundingClientRect = () => new DOMRect(0, 0, 200, 80);
  // jsdom has no hit testing. Record which coordinates the probe uses.
  const prior = document.elementsFromPoint;
  const probe = vi.fn((_x: number, _y: number) => [button]);
  document.elementsFromPoint = probe;
  onTestFinished(() => {
    document.elementsFromPoint = prior;
  });
  const { result } = layout(button, card);

  frame();

  // The probe asks in the layout viewport's client coordinates — the space
  // `getBoundingClientRect` and pointer `clientX`/`clientY` report — with
  // no offset added or removed: the rect's centre is (160, 230) there.
  expect(probe).toHaveBeenCalledWith(160, 230);
  expect(probe.mock.calls.length).toBeGreaterThan(0);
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
  const box = { top, revealTop: 200, revealAfter };
  const target = scrollTarget("button", box);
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
    const node = appendNode("button");
    node.getBoundingClientRect = box;
    return node;
  };
  const edit = makeTarget();
  edit.setAttribute("data-guide-pepper-recovery", "edit");
  const unbindEdit = bindTarget("item.edit", edit);
  const tour = {
    ...editStep,
    target: "item.editor.save",
    message: "Save",
    step: 6,
    count: 8,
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
  act(() => {
    unbindEdit();
    unbindSave = bindTarget("item.editor.save", save);
    unbindOptions = bindTarget("editor.password-options", options);
  });
  const expectTarget = (id: string) =>
    waitFor(() => expect(result.current.target).toBe(id));
  await expectTarget("editor.password-options");
  act(() => {
    bindTarget("editor.pepper-options", pepper);
  });
  await expectTarget("editor.pepper-options");
  act(() => save.removeAttribute("data-guide-pepper-recovery"));
  await expectTarget("item.editor.save");
  unmount();
  unbindSave();
  unbindOptions();
  const generate = makeTarget();
  generate.setAttribute("data-guide-pepper-recovery", "generate");
  bindTarget("editor.generate-password", generate);
  const generateStep = { ...tour, target: "editor.generate-password" };
  const generation = renderHook(() =>
    useCoachLayout(2, generateStep, card, true),
  );
  expect(generation.result.current.target).toBe("editor.pepper-options");
  act(() => generate.removeAttribute("data-guide-pepper-recovery"));
  await waitFor(() =>
    expect(generation.result.current.target).toBe("editor.generate-password"),
  );
});

it.each(["wheel", "touch", "drag", "keyboard", "tab", "other field"])(
  "respects %s scrolling and resumes for a reopened target or a new step",
  (intent) => {
    const { node, box, scroll, frame, rerender, setTarget } = phoneButton(
      200,
      1,
      "one",
    );
    const other = appendNode("input");
    const coach = appendNode("div");
    coach.className = "coach";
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

/** Declare connector targets only for the two phone layout cases. */
async function phoneFrames() {
  onTestFinished(
    await declareTutorialForTest("connectors.external", {
      targets: CONNECTIONS_TARGETS,
    }),
  );
  vi.stubGlobal("innerWidth", 390);
  vi.stubGlobal("innerHeight", 844);
  stubScreen({ narrow: true, coarse: false });
  return manualFrames();
}

it("publishes how far up a bottom-docked card reaches, and only while it is there", async () => {
  const frame = await phoneFrames();
  const button = appendNode("button");
  let top = 60;
  button.getBoundingClientRect = () => new DOMRect(20, top, 44, 44);
  const card = appendNode("div");
  card.getBoundingClientRect = () => new DOMRect(0, 700, 374, 80);
  const { result, unmount } = layout(button, card);
  const published = () =>
    document.documentElement.style.getPropertyValue("--coach-dock-end");

  // The toast stack needs the bottom card’s height to keep its keys visible.
  frame();
  expect(result.current.placement).toEqual({ kind: "dock", edge: "bottom" });
  expect(published()).toBe("80px");

  // A top-docked card leaves the full bottom edge available.
  top = 760;
  frame();
  expect(result.current.placement).toEqual({ kind: "dock", edge: "top" });
  expect(published()).toBe("");

  // Back at the bottom edge, and the value leaves with the card.
  top = 60;
  frame();
  expect(published()).toBe("80px");
  unmount();
  expect(published()).toBe("");
});

it("keeps a connector's button clear once the person scrolls to it", async () => {
  const frame = await phoneFrames();
  const form = appendNode("form");
  const field = document.createElement("input");
  const button = document.createElement("button");
  form.append(field, button);
  const card = appendNode("div");
  let fieldTop = -200;
  let buttonTop = 420;
  field.getBoundingClientRect = () => new DOMRect(16, fieldTop, 358, 44);
  button.getBoundingClientRect = () => new DOMRect(16, buttonTop, 44, 44);
  card.getBoundingClientRect = () => new DOMRect(8, 627, 374, 209);
  field.focus();
  const { result, unmount } = layout(button, card, {
    ...editStep,
    target: "connections.connect.commit",
    message: "Connect",
    step: 4,
    count: 5,
  });
  const at = (nextField: number, nextButton: number) => {
    fieldTop = nextField;
    buttonTop = nextButton;
    frame();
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
});
