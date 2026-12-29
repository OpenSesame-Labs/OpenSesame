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

function attached(tag: "a" | "button" | "select") {
  const element = document.createElement(tag);
  document.body.append(element);
  return element;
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
  // jsdom lays nothing out, so stub the box a visible control reports; the
  // appear wait settles on `visibleTargetRect`, not on the resolver's
  // pointable-element fallback.
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 120, 40),
  );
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
  element.getBoundingClientRect = () => new DOMRect(10, 2_000, 44, 44);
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
