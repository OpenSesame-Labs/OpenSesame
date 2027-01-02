/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createKeymapHandler, registerRailKeymap } from "./keymap.js";
import { handlePaneEscape } from "./pane-escape.js";

afterEach(() => document.body.replaceChildren());

function keydown(key: string, init?: KeyboardEventInit) {
  const defaults = { bubbles: true, cancelable: true };
  return new KeyboardEvent("keydown", { key, ...defaults, ...init });
}

function captureKeys(showHelp = vi.fn()) {
  const handler = createKeymapHandler({ navigate: vi.fn(), showHelp });
  return (target: Element | null, key: string, init?: KeyboardEventInit) => {
    if (!target) throw new Error("Missing keyboard target");
    const event = keydown(key, init);
    window.addEventListener("keydown", handler, { capture: true, once: true });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
}

it("leaves searchable rail tab stops and native button activation to the browser", () => {
  const tree = document.createElement("nav");
  tree.className = "railtree";
  const search = document.createElement("input");
  const more = document.createElement("button");
  tree.append(search, more);
  document.body.append(tree);
  const press = captureKeys();
  for (const [target, key] of [
    [tree, "Tab"],
    [search, "j"],
    [more, "Enter"],
    [more, " "],
    [more, "Tab"],
  ] as const) {
    expect(press(target, key, { bubbles: false })).toBe(false);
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
    const press = captureKeys();
    for (const target of [control, child]) {
      for (const key of ["Enter", " "]) {
        expect(press(target, key)).toBe(false);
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
    const press = captureKeys();
    for (const shiftKey of [false, true]) {
      expect(press(tree, "Tab", { shiftKey })).toBe(false);
    }
  },
);

it("does not steal focus out of a modal for the command chord", () => {
  document.body.innerHTML =
    '<input id="command-bar-input"><section role="dialog" aria-modal="true"><button>Cancel</button></section>';
  const cancel = document.querySelector("button");
  cancel?.focus();
  const handler = createKeymapHandler({ navigate: vi.fn(), showHelp: vi.fn() });
  const chord = keydown("l", { ctrlKey: true, bubbles: false });
  handler(chord);
  expect(document.activeElement).toBe(cancel);
  expect(chord.defaultPrevented).toBe(false);
});

function tourCard() {
  const card = document.createElement("div");
  card.className = "coach";
  card.innerHTML =
    '<section class="coach__card"><button id="next">Next</button></section>';
  document.body.append(card);
  return card.querySelector("button");
}

it.each(["ArrowLeft", "ArrowRight"])(
  "leaves %s on a tour's card to the tour, and takes it back beside the card",
  (key) => {
    document.body.innerHTML = '<button id="page">Generate</button>';
    const next = tourCard();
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
    const press = captureKeys();
    expect(press(next, key)).toBe(false);
    expect(moved).not.toHaveBeenCalled();
    expect(press(document.getElementById("page"), key)).toBe(true);
    expect(moved).toHaveBeenCalled();
    release();
  },
);

it("takes from a tour's card only the arrows that step the tour", () => {
  const next = tourCard();
  const showHelp = vi.fn();
  const press = captureKeys(showHelp);
  const prevented = press(next, "?", {
    shiftKey: true,
  });
  expect(showHelp).toHaveBeenCalledOnce();
  expect(prevented).toBe(true);
});

function paneFixture(kind = "input", className = "vault__detail") {
  const pane = document.createElement("section");
  pane.className = className;
  const field = document.createElement(kind);
  if (kind === "div") {
    field.contentEditable = "true";
    field.setAttribute("contenteditable", "true");
    field.tabIndex = 0;
  }
  const close = document.createElement("button");
  close.dataset.paneClose = "";
  const onClose = vi.fn();
  close.addEventListener("click", onClose);
  pane.append(field, close);
  document.body.append(pane);
  return { pane, field, close, onClose };
}

function pressEscape(target: HTMLElement, init?: KeyboardEventInit) {
  const event = keydown("Escape", init);
  target.addEventListener("keydown", handlePaneEscape, { once: true });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

function focusAndEscape(field: HTMLElement, init?: KeyboardEventInit) {
  field.focus();
  return pressEscape(field, init);
}

describe("pane Escape", () => {
  it.each(["input", "textarea", "div"])(
    "leaves %s intact before closing its pane on a separate Escape",
    (kind) => {
      const { pane, field, onClose } = paneFixture(kind);
      expect(focusAndEscape(field)).toBe(true);
      expect(document.activeElement).toBe(pane);
      expect(onClose).not.toHaveBeenCalled();
      pressEscape(pane);
      expect(onClose).toHaveBeenCalledOnce();
    },
  );

  it("lets a combobox dismiss its own content before leaving its pane", () => {
    const { pane, field } = paneFixture();
    field.dataset.ownsEscape = "";
    expect(focusAndEscape(field)).toBe(false);
    expect(document.activeElement).toBe(field);
    delete field.dataset.ownsEscape;
    expect(pressEscape(field)).toBe(true);
    expect(document.activeElement).toBe(pane);
  });

  it("runs blur without clearing the field or submitting", () => {
    const { pane, field } = paneFixture("textarea");
    field.textContent = "draft to keep";
    const blur = vi.fn();
    field.addEventListener("blur", blur);
    focusAndEscape(field);
    expect(blur).toHaveBeenCalledOnce();
    expect(field.textContent).toBe("draft to keep");
    expect(document.activeElement).toBe(pane);
  });

  it("keeps nonclosable panes focused and never closes a nested pane", () => {
    const { pane, field, close, onClose } = paneFixture("input", "panel");
    const nested = document.createElement("section");
    nested.className = "panel";
    nested.append(close);
    pane.append(nested);
    focusAndEscape(field);
    pressEscape(pane);
    expect(document.activeElement).toBe(pane);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not close disabled or hidden actions", () => {
    const { pane, field, close, onClose } = paneFixture();
    focusAndEscape(field);
    close.disabled = true;
    pressEscape(pane);
    close.disabled = false;
    close.hidden = true;
    pressEscape(pane);
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each([
    { isComposing: true },
    { ctrlKey: true },
    { altKey: true },
    { metaKey: true },
    { shiftKey: true },
  ])("leaves composition and modified Escape alone: %j", (init) => {
    const { field, onClose } = paneFixture();
    expect(focusAndEscape(field, init)).toBe(false);
    expect(document.activeElement).toBe(field);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("holding Escape cannot dismiss after leaving the field", () => {
    const { pane, field, onClose } = paneFixture();
    focusAndEscape(field);
    pressEscape(pane, { repeat: true });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("the shell keymap uses the same focus transition instead of tree shortcuts", () => {
    const { field, pane } = paneFixture();
    const navigate = vi.fn();
    const handler = createKeymapHandler({ navigate, showHelp: vi.fn() });
    window.addEventListener("keydown", handler, true);
    try {
      field.focus();
      field.dispatchEvent(keydown("Escape"));
      expect(document.activeElement).toBe(pane);
      expect(navigate).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", handler, true);
    }
  });
});
