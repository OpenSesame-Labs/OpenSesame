/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  GUIDE_TARGETS_ATTRIBUTE,
  type MountOptions,
  mountGuideTarget,
  observeGuideTarget,
  reportGuideActivation,
  resolveGuideTargetElement,
  subscribeToGuideTargets,
} from "./targets.js";
import {
  isPointable,
  revealVisibleTarget,
  visibleTargetRect,
} from "./visible-target.js";

function attached(tag: keyof HTMLElementTagNameMap, parent = document.body) {
  const element = document.createElement(tag);
  parent.append(element);
  return element;
}

// jsdom doesn't lay out controls. Give each one a movable box.
function place(el: HTMLElement, x: number, y: number, w = 44, h = 44) {
  const box = new DOMRect(x, y, w, h);
  el.getBoundingClientRect = () => box;
  return box;
}

const target = "vault.import";

function bind(
  element: HTMLElement,
  id: string = target,
  options?: MountOptions,
) {
  const detach = mountGuideTarget(id, element, options);
  onTestFinished(detach);
  return detach;
}

/** Activate within this turn, then cancel any outstanding wait. */
async function activated(act: () => void) {
  const controller = new AbortController();
  const waiting = observeGuideTarget(target, "activate", controller.signal);
  act();
  await Promise.resolve();
  controller.abort();
  try {
    await waiting;
    return true;
  } catch (error) {
    expect(error).toMatchObject({ name: "AbortError" });
    return false;
  }
}

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("waits until an already mounted control becomes visible", async () => {
  vi.useFakeTimers();
  const element = attached("a");
  element.style.display = "none";
  bind(element);
  const controller = new AbortController();
  const settled = vi.fn();
  void observeGuideTarget(target, "appear", controller.signal).then(settled);
  await vi.advanceTimersByTimeAsync(100);
  expect(settled).not.toHaveBeenCalled();
  place(element, 0, 0, 120, 40);
  await vi.advanceTimersByTimeAsync(100);
  // A box alone is not enough while the control stays unpointable.
  expect(settled).not.toHaveBeenCalled();
  element.style.display = "block";
  await vi.advanceTimersByTimeAsync(100);
  expect(settled).toHaveBeenCalledOnce();
});

it("does not scroll after the reveal wait has been aborted", async () => {
  const controller = new AbortController();
  onTestFinished(subscribeToGuideTargets(() => controller.abort()));
  const waiting = observeGuideTarget(target, "appear", controller.signal, {
    allowOffscreen: true,
  });
  const element = attached("a");
  place(element, 10, 2_000);
  element.scrollIntoView = vi.fn();
  bind(element);
  await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
  expect(element.scrollIntoView).not.toHaveBeenCalled();
});

describe("how a guide target is activated", () => {
  it("waits for a selection instead of opening a select", async () => {
    const select = attached("select");
    bind(select);
    expect(await activated(() => select.click())).toBe(false);
    expect(
      await activated(() => select.dispatchEvent(new Event("change"))),
    ).toBe(true);
  });

  it("is a click on its element by default", async () => {
    const element = attached("a");
    bind(element);
    expect(await activated(() => element.click())).toBe(true);
  });

  it("ignores Enter released on the next screen after a keyboard click", async () => {
    const next = attached("button");
    bind(next);
    next.focus();
    expect(
      await activated(() =>
        next.dispatchEvent(
          new KeyboardEvent("keyup", { key: "Enter", bubbles: true }),
        ),
      ),
    ).toBe(false);
    expect(await activated(() => next.click())).toBe(true);
  });

  it("is only what its own code reports when it is mounted manual", async () => {
    const element = attached("a");
    bind(element, target, { activation: "manual" });
    // A tap on the Add button does something else, so it is not the slide.
    expect(await activated(() => element.click())).toBe(false);
    expect(await activated(() => reportGuideActivation(target))).toBe(true);
  });
});

describe("the attribute a bound control carries", () => {
  function boundButton() {
    const element = attached("button");
    return { element, detach: bind(element, "vault.create") };
  }

  it("names the target while it is bound and drops it on unbind", () => {
    const { element, detach } = boundButton();
    expect(element.getAttribute(GUIDE_TARGETS_ATTRIBUTE)).toBe("vault.create");
    expect(
      document.querySelector(`[${GUIDE_TARGETS_ATTRIBUTE}~="vault.create"]`),
    ).toBe(resolveGuideTargetElement("vault.create"));
    detach();
    expect(element.hasAttribute(GUIDE_TARGETS_ATTRIBUTE)).toBe(false);
  });

  it("lists every id one element answers to and removes only the one unbound", () => {
    const { element, detach: first } = boundButton();
    const second = bind(element, "shell.lock");
    expect(element.getAttribute(GUIDE_TARGETS_ATTRIBUTE)).toBe(
      "vault.create shell.lock",
    );
    first();
    expect(element.getAttribute(GUIDE_TARGETS_ATTRIBUTE)).toBe("shell.lock");
    second();
    expect(element.hasAttribute(GUIDE_TARGETS_ATTRIBUTE)).toBe(false);
  });
});

describe("a tutorial target's visibility", () => {
  it("rejects controls hidden by an ancestor", () => {
    const parent = attached("div");
    const button = attached("button", parent);
    parent.setAttribute("aria-hidden", "true");
    expect(isPointable(button)).toBe(false);
    parent.removeAttribute("aria-hidden");
    parent.style.opacity = "0";
    expect(isPointable(button)).toBe(false);
  });

  it("clips the highlight to the visible portion inside a scrollport", () => {
    const parent = attached("div");
    const button = attached("button", parent);
    parent.style.overflowY = "auto";
    place(parent, 0, 100, 300, 200);
    place(button, 30, 280);
    Object.defineProperty(parent, "clientHeight", { value: 200 });
    const edges = { left: 30, top: 280, right: 74, bottom: 300 };
    const visible = visibleTargetRect(button);
    expect(visible).toEqual({ ...edges, width: 44, height: 20 });
    place(button, 30, 310);
    expect(visibleTargetRect(button)).toBeNull();
  });

  it("clips to the visual viewport when the on-screen keyboard shifts it", () => {
    vi.stubGlobal("visualViewport", {
      offsetLeft: 0,
      offsetTop: 200,
      width: 390,
      height: 300,
    });
    const button = attached("button");
    place(button, 20, 180, 44, 50);
    const edges = { left: 20, top: 200, right: 64, bottom: 230 };
    const visible = visibleTargetRect(button);
    expect(visible).toEqual({ ...edges, width: 44, height: 30 });
    place(button, 20, 510);
    expect(visibleTargetRect(button)).toBeNull();
  });

  it("does not repeatedly scroll a clipped target and notices manual reveal", () => {
    const clip = attached("div");
    clip.style.overflow = "hidden";
    place(clip, 0, 0, 100, 50);
    Object.defineProperties(clip, {
      clientWidth: { value: 100 },
      clientHeight: { value: 50 },
    });
    const button = attached("button", clip);
    const box = place(button, 10, 100);
    button.scrollIntoView = vi.fn();
    const attempted = new WeakSet<HTMLElement>();
    expect(revealVisibleTarget([button], attempted)).toBe(false);
    expect(revealVisibleTarget([button], attempted)).toBe(false);
    expect(button.scrollIntoView).toHaveBeenCalledOnce();
    box.y = 2;
    expect(revealVisibleTarget([button], attempted)).toBe(true);
    expect(button.scrollIntoView).toHaveBeenCalledOnce();
  });

  it("does not count a target that becomes hidden during reveal", () => {
    const button = attached("button");
    const box = place(button, 10, 2_000);
    button.scrollIntoView = () => {
      box.y = 10;
      button.style.display = "none";
    };
    expect(revealVisibleTarget([button], new WeakSet())).toBe(false);
  });
});
