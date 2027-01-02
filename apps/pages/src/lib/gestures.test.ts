/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  claimHorizontalDrags,
  gestureLimits,
  longPress,
  swipe,
  swipeBack,
} from "./gestures.js";

/** What a synthetic pointer needs to carry for the gestures to read it. */
type PointerInit = {
  x?: number;
  y?: number;
  pointerType?: string;
  /** Which finger: a second one makes the touch two-fingered. */
  id?: number;
};

/**
 * A pointer event jsdom will dispatch, carrying the fields the gestures
 * read. jsdom has no PointerEvent constructor, so this is a MouseEvent —
 * which already carries clientX/clientY/timeStamp — with `pointerType`
 * defined on it. It is returned as an Event because dispatching is all a
 * caller does with it, which keeps the fake honest about what it is.
 */
function pointer(type: string, init: PointerInit = {}): Event {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.x ?? 0,
    clientY: init.y ?? 0,
  });
  Object.defineProperty(event, "pointerType", {
    value: init.pointerType ?? "touch",
  });
  Object.defineProperty(event, "pointerId", { value: init.id ?? 1 });
  return event;
}

function mount(): HTMLDivElement {
  const el = document.createElement("div");
  document.body.append(el);
  return el;
}

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

type Point = [x: number, y: number];

function drag(
  el: HTMLElement,
  [x, y]: Point,
  [endX, endY]: Point,
  pointerType = "touch",
) {
  el.dispatchEvent(pointer("pointerdown", { x, y, pointerType }));
  el.dispatchEvent(pointer("pointerup", { x: endX, y: endY, pointerType }));
}

const pastThreshold = 10 + gestureLimits.swipeMinX + 5;

function listenBack() {
  const el = mount();
  const back = vi.fn();
  const stop = swipeBack(el, back);
  return { el, back, stop };
}

describe("swipeBack", () => {
  it("fires on a rightward drag past the threshold", () => {
    const { el, back } = listenBack();
    drag(el, [10, 100], [pastThreshold, 108]);
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("ignores a vertical drag — that is a scroll, not a swipe", () => {
    const { el, back } = listenBack();
    drag(el, [10, 100], [pastThreshold, 100 + gestureLimits.swipeMaxY + 10]);
    expect(back).not.toHaveBeenCalled();
  });

  it("ignores a leftward drag and a short one", () => {
    const { el, back } = listenBack();
    drag(el, [200, 50], [100, 50]);
    drag(el, [10, 50], [30, 50]);
    expect(back).not.toHaveBeenCalled();
  });

  it("leaves the mouse alone: a drag with a mouse is a selection", () => {
    const { el, back } = listenBack();
    drag(el, [10, 50], [300, 50], "mouse");
    expect(back).not.toHaveBeenCalled();
  });

  it("stops listening once disposed", () => {
    const { el, back, stop } = listenBack();
    stop();
    drag(el, [10, 50], [300, 50]);
    expect(back).not.toHaveBeenCalled();
  });
});

describe("longPress", () => {
  const start = { x: 40, y: 40 };
  function press({ pointerType = "touch", disposed = false } = {}) {
    vi.useFakeTimers();
    const el = mount();
    const hold = vi.fn();
    const stop = longPress(el, hold);
    if (disposed) stop();
    el.dispatchEvent(pointer("pointerdown", { ...start, pointerType }));
    return { el, hold };
  }

  it("fires after the hold", () => {
    const { hold } = press();
    vi.advanceTimersByTime(gestureLimits.longPressMs + 10);
    expect(hold).toHaveBeenCalledTimes(1);
  });

  it("abandons the hold when the finger wanders — that is a scroll", () => {
    const { el, hold } = press();
    const y = start.y + gestureLimits.longPressSlop + 5;
    el.dispatchEvent(pointer("pointermove", { ...start, y }));
    vi.advanceTimersByTime(gestureLimits.longPressMs + 10);
    expect(hold).not.toHaveBeenCalled();
  });

  it("abandons the hold when the finger lifts early — that is a tap", () => {
    const { el, hold } = press();
    vi.advanceTimersByTime(gestureLimits.longPressMs - 50);
    el.dispatchEvent(pointer("pointerup", start));
    vi.advanceTimersByTime(200);
    expect(hold).not.toHaveBeenCalled();
  });

  it("leaves the mouse alone: hovering is not holding", () => {
    const { hold } = press({ pointerType: "mouse" });
    vi.advanceTimersByTime(gestureLimits.longPressMs + 50);
    expect(hold).not.toHaveBeenCalled();
  });

  it("stops listening once disposed", () => {
    const { hold } = press({ disposed: true });
    vi.advanceTimersByTime(gestureLimits.longPressMs + 50);
    expect(hold).not.toHaveBeenCalled();
  });
});

describe("two fingers are not a one-finger swipe", () => {
  /** Two fingers go down, travel `dx`, and lift, one after the other. */
  function twoFingers(el: HTMLElement, dx: number) {
    el.dispatchEvent(pointer("pointerdown", { x: 100, y: 100, id: 1 }));
    el.dispatchEvent(pointer("pointerdown", { x: 180, y: 100, id: 2 }));
    el.dispatchEvent(pointer("pointerup", { x: 100 + dx, y: 100, id: 1 }));
    el.dispatchEvent(pointer("pointerup", { x: 180 + dx, y: 100, id: 2 }));
  }

  it("never opens a row's menu or goes back, so the keymap's gesture is the only one", () => {
    const el = mount();
    const menu = vi.fn();
    const back = vi.fn();
    swipe(el, "left", menu);
    swipeBack(el, back);
    twoFingers(el, -120);
    twoFingers(el, 120);
    expect(menu).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
  });

  it("hears one finger again once both have lifted", () => {
    const { el, back } = listenBack();
    twoFingers(el, 120);
    drag(el, [10, 100], [pastThreshold, 100]);
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("forgets a finger that was cancelled", () => {
    const { el, back } = listenBack();
    el.dispatchEvent(pointer("pointerdown", { x: 100, y: 100, id: 1 }));
    el.dispatchEvent(pointer("pointerdown", { x: 180, y: 100, id: 2 }));
    el.dispatchEvent(pointer("pointercancel", { id: 1 }));
    el.dispatchEvent(pointer("pointercancel", { id: 2 }));
    drag(el, [10, 100], [pastThreshold, 100]);
    expect(back).toHaveBeenCalledTimes(1);
  });
});

describe("swipe", () => {
  it("fires on a leftward drag, naming the element it started on", () => {
    const el = mount();
    const child = document.createElement("span");
    el.append(child);
    const on = vi.fn();
    swipe(el, "left", on);
    child.dispatchEvent(pointer("pointerdown", { x: 300, y: 100 }));
    el.dispatchEvent(
      pointer("pointerup", { x: 300 - gestureLimits.swipeMinX - 5, y: 104 }),
    );
    expect(on).toHaveBeenCalledTimes(1);
    expect(on.mock.calls[0]?.[1]).toBe(child);
  });

  it("a left swipe ignores a rightward drag, and back ignores a leftward one", () => {
    const el = mount();
    const left = vi.fn();
    const back = vi.fn();
    swipe(el, "left", left);
    swipeBack(el, back);
    drag(el, [10, 100], [120, 100]);
    expect(left).not.toHaveBeenCalled();
    expect(back).toHaveBeenCalledTimes(1);
    drag(el, [300, 100], [190, 100]);
    expect(left).toHaveBeenCalledTimes(1);
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("a mouse never swipes", () => {
    const el = mount();
    const on = vi.fn();
    swipe(el, "left", on);
    drag(el, [300, 100], [100, 100], "mouse");
    expect(on).not.toHaveBeenCalled();
  });
});

describe("claimHorizontalDrags", () => {
  const start: Point = [300, 100];
  const second: Point = [100, 100];
  function begin(disposed = false) {
    const el = mount();
    const stop = claimHorizontalDrags(el);
    if (disposed) stop();
    function send(type: string, points: Point[], cancelable = true) {
      const event = new Event(type, { bubbles: true, cancelable });
      const touches = points.map(([clientX, clientY]) => ({
        clientX,
        clientY,
      }));
      Object.defineProperty(event, "touches", { value: touches });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    }
    send("touchstart", [start]);
    return send;
  }

  it("cancels a drag that has gone sideways, so the browser starts no fling", () => {
    const send = begin();
    expect(send("touchmove", [[260, 102]])).toBe(true);
    // Claimed for the rest of the touch, even where it wobbles upward.
    expect(send("touchmove", [[255, 150]])).toBe(true);
  });

  it("leaves a vertical scroll alone, and a drag too small to tell", () => {
    const send = begin();
    const tiny: Point = [300 - gestureLimits.dragClaimSlop, 100];
    expect(send("touchmove", [tiny])).toBe(false);
    expect(send("touchmove", [[290, 180]])).toBe(false);
    // A scroll that began vertically is not taken over when it drifts.
    expect(send("touchmove", [[200, 185]])).toBe(false);
  });

  it("forgets the claim when the touch ends, and leaves a pinch alone", () => {
    const send = begin();
    send("touchmove", [[240, 100]]);
    send("touchend", []);
    send("touchstart", [start]);
    expect(send("touchmove", [[300, 160]])).toBe(false);
    send("touchstart", [start, second]);
    expect(send("touchmove", [[200, 100], second])).toBe(false);
  });

  it("does not try to cancel what the browser already took", () => {
    const send = begin();
    expect(send("touchmove", [[200, 100]], false)).toBe(false);
  });

  it("stands down when disposed", () => {
    const send = begin(true);
    expect(send("touchmove", [[200, 100]])).toBe(false);
  });
});
