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

  it("reveals a field clipped by the vault detail pane", async () => {
    const input = field();
    const detail = document.createElement("div");
    detail.className = "vault__detail";
    document.body.append(detail);
    detail.append(input);
    vi.spyOn(input, "getBoundingClientRect").mockReturnValue(
      box({
        x: 20,
        y: 640,
        top: 640,
        left: 20,
        bottom: 684,
        right: 200,
        width: 180,
        height: 44,
      }),
    );
    vi.spyOn(detail, "getBoundingClientRect").mockReturnValue(
      box({
        x: 0,
        y: 80,
        top: 80,
        left: 0,
        bottom: 620,
        right: 800,
        width: 800,
        height: 540,
      }),
    );
    const scroll = vi.fn();
    input.scrollIntoView = scroll;
    focusFieldWithoutJitter(input);
    await new Promise((resolve) => {
      requestAnimationFrame(() => resolve(undefined));
    });
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it("reveals a field covered by the status line", async () => {
    const input = field();
    const detail = document.createElement("div");
    detail.className = "vault__detail";
    const status = document.createElement("div");
    status.className = "statusline";
    document.body.append(detail, status);
    detail.append(input);
    vi.spyOn(input, "getBoundingClientRect").mockReturnValue(
      box({
        x: 20,
        y: 700,
        top: 700,
        left: 20,
        bottom: 744,
        right: 200,
        width: 180,
        height: 44,
      }),
    );
    vi.spyOn(detail, "getBoundingClientRect").mockReturnValue(
      box({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        bottom: 800,
        right: 1200,
        width: 1200,
        height: 800,
      }),
    );
    vi.spyOn(status, "getBoundingClientRect").mockReturnValue(
      box({
        x: 0,
        y: 720,
        top: 720,
        left: 0,
        bottom: 776,
        right: 1200,
        width: 1200,
        height: 56,
      }),
    );
    const scroll = vi.fn();
    input.scrollIntoView = scroll;
    const scrollBy = vi.fn();
    Object.defineProperty(window, "scrollBy", {
      configurable: true,
      value: scrollBy,
    });
    focusFieldWithoutJitter(input);
    await new Promise((resolve) => {
      requestAnimationFrame(() => resolve(undefined));
    });
    // nearest would no-op: the field is inside the window and the pane.
    expect(scroll).not.toHaveBeenCalled();
    expect(scrollBy).toHaveBeenCalled();
  });

  it("leaves a field inside the pane and clear of the status line", async () => {
    const input = field();
    const detail = document.createElement("div");
    detail.className = "vault__detail";
    const status = document.createElement("div");
    status.className = "statusline";
    document.body.append(detail, status);
    detail.append(input);
    vi.spyOn(input, "getBoundingClientRect").mockReturnValue(
      box({
        x: 20,
        y: 100,
        top: 100,
        left: 20,
        bottom: 144,
        right: 200,
        width: 180,
        height: 44,
      }),
    );
    vi.spyOn(detail, "getBoundingClientRect").mockReturnValue(
      box({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        bottom: 700,
        right: 1200,
        width: 1200,
        height: 700,
      }),
    );
    vi.spyOn(status, "getBoundingClientRect").mockReturnValue(
      box({
        x: 0,
        y: 744,
        top: 744,
        left: 0,
        bottom: 800,
        right: 1200,
        width: 1200,
        height: 56,
      }),
    );
    const scroll = vi.fn();
    input.scrollIntoView = scroll;
    focusFieldWithoutJitter(input);
    await new Promise((resolve) => {
      requestAnimationFrame(() => resolve(undefined));
    });
    expect(scroll).not.toHaveBeenCalled();
  });
});
