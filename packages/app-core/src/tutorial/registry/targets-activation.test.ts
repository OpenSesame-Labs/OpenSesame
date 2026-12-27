/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GUIDE_TARGETS_ATTRIBUTE,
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

describe("targets mark", () => {
  function attached(): HTMLButtonElement {
    const element = document.createElement("button");
    document.body.append(element);
    return element;
  }

  describe("the attribute a bound control carries", () => {
    it("names the target while it is bound and drops it on unbind", () => {
      const element = attached();
      const detach = mountGuideTarget("vault.create", element);
      expect(element.getAttribute(GUIDE_TARGETS_ATTRIBUTE)).toBe(
        "vault.create",
      );
      expect(
        document.querySelector(`[${GUIDE_TARGETS_ATTRIBUTE}~="vault.create"]`),
      ).toBe(resolveGuideTargetElement("vault.create"));
      detach();
      expect(element.hasAttribute(GUIDE_TARGETS_ATTRIBUTE)).toBe(false);
      element.remove();
    });

    it("lists every id one element answers to and removes only the one unbound", () => {
      const element = attached();
      const first = mountGuideTarget("vault.create", element);
      const second = mountGuideTarget("shell.lock", element);
      expect(element.getAttribute(GUIDE_TARGETS_ATTRIBUTE)).toBe(
        "vault.create shell.lock",
      );
      first();
      expect(element.getAttribute(GUIDE_TARGETS_ATTRIBUTE)).toBe("shell.lock");
      second();
      expect(element.hasAttribute(GUIDE_TARGETS_ATTRIBUTE)).toBe(false);
      element.remove();
    });
  });
});

describe("visible target", () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe("a tutorial target's visibility", () => {
    it("rejects controls hidden by an ancestor", () => {
      const parent = document.createElement("div");
      const button = document.createElement("button");
      parent.append(button);
      document.body.append(parent);
      parent.setAttribute("aria-hidden", "true");
      expect(isPointable(button)).toBe(false);
      parent.removeAttribute("aria-hidden");
      parent.style.opacity = "0";
      expect(isPointable(button)).toBe(false);
    });

    it("clips the highlight to the visible portion inside a scrollport", () => {
      const parent = document.createElement("div");
      const button = document.createElement("button");
      parent.style.overflowY = "auto";
      parent.append(button);
      document.body.append(parent);
      vi.spyOn(parent, "getBoundingClientRect").mockReturnValue(
        new DOMRect(0, 100, 300, 200),
      );
      vi.spyOn(button, "getBoundingClientRect").mockReturnValue(
        new DOMRect(30, 280, 44, 44),
      );
      Object.defineProperty(parent, "clientHeight", { value: 200 });
      expect(visibleTargetRect(button)).toEqual({
        left: 30,
        top: 280,
        right: 74,
        bottom: 300,
        width: 44,
        height: 20,
      });
      vi.spyOn(button, "getBoundingClientRect").mockReturnValue(
        new DOMRect(30, 310, 44, 44),
      );
      expect(visibleTargetRect(button)).toBeNull();
    });

    it("clips to the visual viewport when the on-screen keyboard shifts it", () => {
      vi.stubGlobal("visualViewport", {
        offsetLeft: 0,
        offsetTop: 200,
        width: 390,
        height: 300,
      });
      const button = document.createElement("button");
      document.body.append(button);
      vi.spyOn(button, "getBoundingClientRect").mockReturnValue(
        new DOMRect(20, 180, 44, 50),
      );
      expect(visibleTargetRect(button)).toEqual({
        left: 20,
        top: 200,
        right: 64,
        bottom: 230,
        width: 44,
        height: 30,
      });
      vi.spyOn(button, "getBoundingClientRect").mockReturnValue(
        new DOMRect(20, 510, 44, 44),
      );
      expect(visibleTargetRect(button)).toBeNull();
    });

    it("does not repeatedly scroll a clipped target and notices manual reveal", () => {
      const clip = document.createElement("div");
      clip.style.overflow = "hidden";
      clip.getBoundingClientRect = () => new DOMRect(0, 0, 100, 50);
      Object.defineProperties(clip, {
        clientWidth: { value: 100 },
        clientHeight: { value: 50 },
      });
      const button = document.createElement("button");
      let top = 100;
      button.getBoundingClientRect = () => new DOMRect(10, top, 44, 44);
      button.scrollIntoView = vi.fn();
      clip.append(button);
      document.body.append(clip);
      const attempted = new WeakSet<HTMLElement>();
      expect(revealVisibleTarget([button], attempted)).toBe(false);
      expect(revealVisibleTarget([button], attempted)).toBe(false);
      expect(button.scrollIntoView).toHaveBeenCalledOnce();
      top = 2;
      expect(revealVisibleTarget([button], attempted)).toBe(true);
      expect(button.scrollIntoView).toHaveBeenCalledOnce();
    });

    it("does not count a target that becomes hidden during reveal", () => {
      const button = document.createElement("button");
      let top = 2_000;
      button.getBoundingClientRect = () => new DOMRect(10, top, 44, 44);
      button.scrollIntoView = () => {
        top = 10;
        button.style.display = "none";
      };
      document.body.append(button);
      expect(revealVisibleTarget([button], new WeakSet())).toBe(false);
    });
  });
});
