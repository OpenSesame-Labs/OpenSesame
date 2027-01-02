/** @vitest-environment jsdom */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gestureLimits } from "../lib/gestures.js";
import { useHold } from "./use-hold.js";

function pointer(type: string, pointerType: string): Event {
  const event = new MouseEvent(type, { bubbles: true, clientX: 5, clientY: 5 });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  return event;
}

function mount(applies?: () => boolean) {
  vi.useFakeTimers();
  const onHold = vi.fn();
  let consume = () => false;
  function Probe() {
    const hold = useHold(onHold, applies);
    consume = hold.consumeHold;
    return (
      <button type="button" ref={hold.bind}>
        held
      </button>
    );
  }
  const button = render(<Probe />).getByRole("button");
  function hold(after?: () => void) {
    act(() => {
      button.dispatchEvent(pointer("pointerdown", "touch"));
      vi.advanceTimersByTime(gestureLimits.longPressMs + 10);
      after?.();
    });
  }
  return { button, hold, onHold, consume: () => consume() };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useHold", () => {
  it("runs once a finger has rested, and tells the click that follows to stand down once", () => {
    const { hold, onHold, consume } = mount();
    hold();
    expect(onHold).toHaveBeenCalledTimes(1);
    expect(consume()).toBe(true);
    expect(consume()).toBe(false);
  });

  it("does nothing for a tap, a mouse, or a finger that left", () => {
    const { button, onHold, consume } = mount();
    act(() => {
      button.dispatchEvent(pointer("pointerdown", "touch"));
      vi.advanceTimersByTime(gestureLimits.longPressMs - 100);
      button.dispatchEvent(pointer("pointerup", "touch"));
      vi.advanceTimersByTime(500);
      button.dispatchEvent(pointer("pointerdown", "mouse"));
      vi.advanceTimersByTime(gestureLimits.longPressMs + 10);
    });
    expect(onHold).not.toHaveBeenCalled();
    expect(consume()).toBe(false);
  });

  it("forgets an old hold when the next press begins", () => {
    const { hold, consume } = mount();
    hold(() => {
      // A press elsewhere on the page — not on the control — is a new
      // sequence too: no click is coming for the hold that has ended.
      document.body.dispatchEvent(pointer("pointerdown", "touch"));
    });
    expect(consume()).toBe(false);
  });

  it("lets go of the element when it unmounts", () => {
    const { hold, onHold } = mount();
    cleanup();
    hold();
    expect(onHold).not.toHaveBeenCalled();
  });
});

describe("useHold — a hold that does not apply", () => {
  it("is not a hold: nothing runs and the click that follows stands", () => {
    const { hold, onHold, consume } = mount(() => false);
    hold();
    expect(onHold).not.toHaveBeenCalled();
    expect(consume()).toBe(false);
  });

  it("asks at the moment of the hold, not when it was bound", () => {
    let drawn = false;
    const { hold, onHold } = mount(() => drawn);
    drawn = true;
    hold();
    expect(onHold).toHaveBeenCalledTimes(1);
  });
});

describe("useHold — a hold that never gets its click", () => {
  it("does not swallow the keyboard activation that comes after it", () => {
    const { hold, consume } = mount();
    hold(() => {
      // Android answers a hold with `contextmenu`, not a click; the person
      // then closes the menu from a hardware keyboard and presses Enter.
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter" }),
      );
    });
    expect(consume()).toBe(false);
  });
});
