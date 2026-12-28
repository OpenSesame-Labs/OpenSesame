/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  mountGuideTarget,
  observeGuideTarget,
  reportGuideActivation,
  subscribeToGuideTargets,
} from "./targets.js";

function attached(): HTMLAnchorElement {
  const element = document.createElement("a");
  document.body.append(element);
  return element;
}

/** Whether a wait for `id` to be activated has settled, after the microtasks. */
async function activated(id: "vault.import", act: () => void) {
  const settled = vi.fn();
  const controller = new AbortController();
  void observeGuideTarget(id, "activate", controller.signal)
    .then(settled)
    .catch(() => undefined);
  act();
  await Promise.resolve();
  await Promise.resolve();
  controller.abort();
  return settled.mock.calls.length > 0;
}

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

it("waits until an already mounted control becomes visible", async () => {
  vi.useFakeTimers();
  const element = attached();
  element.style.display = "none";
  const detach = mountGuideTarget("vault.import", element);
  const controller = new AbortController();
  const settled = vi.fn();
  void observeGuideTarget("vault.import", "appear", controller.signal).then(
    settled,
  );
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
  detach();
});

it("does not scroll after the reveal wait has been aborted", async () => {
  const controller = new AbortController();
  const stop = subscribeToGuideTargets(() => controller.abort());
  const waiting = observeGuideTarget(
    "vault.import",
    "appear",
    controller.signal,
    {
      allowOffscreen: true,
    },
  );
  const element = attached();
  element.getBoundingClientRect = () => new DOMRect(10, 2_000, 44, 44);
  element.scrollIntoView = vi.fn();
  const detach = mountGuideTarget("vault.import", element);
  await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
  expect(element.scrollIntoView).not.toHaveBeenCalled();
  stop();
  detach();
});

describe("how a guide target is activated", () => {
  it("waits for a selection instead of opening a select", async () => {
    const select = document.createElement("select");
    document.body.append(select);
    const detach = mountGuideTarget("vault.import", select);
    try {
      expect(await activated("vault.import", () => select.click())).toBe(false);
      expect(
        await activated("vault.import", () =>
          select.dispatchEvent(new Event("change")),
        ),
      ).toBe(true);
    } finally {
      detach();
    }
  });

  it("is a click on its element by default", async () => {
    const element = attached();
    const detach = mountGuideTarget("vault.import", element);
    expect(await activated("vault.import", () => element.click())).toBe(true);
    detach();
  });

  it("ignores Enter released on the next screen after a keyboard click", async () => {
    const next = document.createElement("button");
    document.body.append(next);
    const detach = mountGuideTarget("vault.import", next);
    next.focus();
    expect(
      await activated("vault.import", () =>
        next.dispatchEvent(
          new KeyboardEvent("keyup", { key: "Enter", bubbles: true }),
        ),
      ),
    ).toBe(false);
    expect(await activated("vault.import", () => next.click())).toBe(true);
    detach();
  });

  it("is only what its own code reports when it is mounted manual", async () => {
    const element = attached();
    const detach = mountGuideTarget("vault.import", element, {
      activation: "manual",
    });
    // A tap on the Add button does something else, so it is not the slide.
    expect(await activated("vault.import", () => element.click())).toBe(false);
    expect(
      await activated("vault.import", () =>
        reportGuideActivation("vault.import"),
      ),
    ).toBe(true);
    detach();
  });
});
