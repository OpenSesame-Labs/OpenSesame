/** @vitest-environment jsdom */
import { afterEach, expect, it, vi } from "vitest";
import { createKeymapHandler, registerRailKeymap } from "./keymap.js";

afterEach(() => document.body.replaceChildren());

it("leaves searchable rail tab stops and native button activation to the browser", () => {
  const tree = document.createElement("nav");
  tree.className = "railtree";
  const search = document.createElement("input");
  const more = document.createElement("button");
  tree.append(search, more);
  document.body.append(tree);
  const handler = createKeymapHandler({ navigate: vi.fn(), showHelp: vi.fn() });
  for (const [target, key] of [
    [tree, "Tab"],
    [search, "j"],
    [more, "Enter"],
    [more, " "],
    [more, "Tab"],
  ] as const) {
    const event = new KeyboardEvent("keydown", { key, cancelable: true });
    window.addEventListener("keydown", handler, { capture: true, once: true });
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  }
});

it.each(["a", "button", "summary"])(
  "preserves Enter and Space on %s, including nested targets",
  (tag) => {
    const control = document.createElement(tag);
    if (tag === "a") control.setAttribute("href", "/vault/new");
    const child = document.createElement("span");
    control.append(child);
    document.body.append(control);
    const handler = createKeymapHandler({
      navigate: vi.fn(),
      showHelp: vi.fn(),
    });
    for (const target of [control, child]) {
      for (const key of ["Enter", " "]) {
        const event = new KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
        });
        window.addEventListener("keydown", handler, {
          capture: true,
          once: true,
        });
        target.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
      }
    }
  },
);

it.each(["railtree", "vtree__rows"])(
  "never traps Tab or Shift-Tab inside %s",
  (className) => {
    const tree = document.createElement("div");
    tree.className = className;
    tree.tabIndex = 0;
    document.body.append(tree);
    const handler = createKeymapHandler({
      navigate: vi.fn(),
      showHelp: vi.fn(),
    });
    for (const shiftKey of [false, true]) {
      const event = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      window.addEventListener("keydown", handler, {
        capture: true,
        once: true,
      });
      tree.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
  },
);

it("does not steal focus out of a modal for the command chord", () => {
  document.body.innerHTML =
    '<input id="command-bar-input"><section role="dialog" aria-modal="true"><button>Cancel</button></section>';
  const cancel = document.querySelector("button");
  cancel?.focus();
  const handler = createKeymapHandler({ navigate: vi.fn(), showHelp: vi.fn() });
  const chord = new KeyboardEvent("keydown", {
    key: "l",
    ctrlKey: true,
    cancelable: true,
  });
  handler(chord);
  expect(document.activeElement).toBe(cancel);
  expect(chord.defaultPrevented).toBe(false);
});

it.each(["ArrowLeft", "ArrowRight"])(
  "leaves %s on a tour's card to the tour, and takes it back beside the card",
  (key) => {
    document.body.innerHTML =
      '<button id="page">Generate</button><div class="coach"><section class="coach__card"><button id="next">Next</button></section></div>';
    const moved = vi.fn();
    const release = registerRailKeymap({
      next: vi.fn(),
      previous: vi.fn(),
      first: vi.fn(),
      last: vi.fn(),
      activate: vi.fn(),
      enter: moved,
      parent: moved,
      focus: moved,
    });
    const handler = createKeymapHandler({
      navigate: vi.fn(),
      showHelp: vi.fn(),
    });
    const press = (id: string) => {
      const event = new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
      });
      window.addEventListener("keydown", handler, {
        capture: true,
        once: true,
      });
      document.getElementById(id)?.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(press("next")).toBe(false);
    expect(moved).not.toHaveBeenCalled();
    expect(press("page")).toBe(true);
    expect(moved).toHaveBeenCalled();
    release();
  },
);

it("takes from a tour's card only the arrows that step the tour", () => {
  document.body.innerHTML =
    '<div class="coach"><section class="coach__card"><button id="next">Next</button></section></div>';
  const showHelp = vi.fn();
  const handler = createKeymapHandler({ navigate: vi.fn(), showHelp });
  const event = new KeyboardEvent("keydown", {
    key: "?",
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  });
  window.addEventListener("keydown", handler, { capture: true, once: true });
  document.getElementById("next")?.dispatchEvent(event);
  expect(showHelp).toHaveBeenCalledOnce();
  expect(event.defaultPrevented).toBe(true);
});
