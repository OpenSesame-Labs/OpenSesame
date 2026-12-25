/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { focusFieldWithoutJitter } from "./focus-field-without-jitter.js";

function box(partial: Partial<DOMRect>): DOMRect {
  return {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    bottom: 0,
    right: 0,
    width: 0,
    height: 0,
    toJSON() {
      return {};
    },
    ...partial,
  } as DOMRect;
}

afterEach(async () => {
  await new Promise((resolve) => {
    requestAnimationFrame(() => resolve(undefined));
  });
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function field(): HTMLInputElement {
  const input = document.createElement("input");
  document.body.append(input);
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: 800,
  });
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 390,
  });
  return input;
}

describe("focusFieldWithoutJitter", () => {
  it("focuses in place when the field is already on screen", async () => {
    const input = field();
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    const scroll = vi.fn();
    input.scrollIntoView = scroll;
    vi.spyOn(input, "getBoundingClientRect").mockReturnValue(
      box({
        x: 0,
        y: 10,
        top: 10,
        left: 0,
        bottom: 54,
        right: 120,
        width: 120,
        height: 44,
      }),
    );
    focusFieldWithoutJitter(input);
    expect(document.activeElement).toBe(input);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    await new Promise((resolve) => {
      requestAnimationFrame(() => resolve(undefined));
    });
    expect(scroll).not.toHaveBeenCalled();
  });

  it("reveals an off-screen field once, on the next frame", async () => {
    const input = field();
    const scroll = vi.fn();
    input.scrollIntoView = scroll;
    vi.spyOn(input, "getBoundingClientRect").mockReturnValue(
      box({
        x: 0,
        y: 1200,
        top: 1200,
        left: 0,
        bottom: 1244,
        right: 160,
        width: 160,
        height: 44,
      }),
    );
    focusFieldWithoutJitter(input);
    focusFieldWithoutJitter(input);
    expect(scroll).not.toHaveBeenCalled();
    await new Promise((resolve) => {
      requestAnimationFrame(() => resolve(undefined));
    });
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenCalledWith({
      block: "nearest",
      behavior: "instant",
    });
  });
});
