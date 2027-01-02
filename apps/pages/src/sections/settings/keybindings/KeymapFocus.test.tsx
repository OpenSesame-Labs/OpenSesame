/** @vitest-environment jsdom */
/** Key capture and reset behavior, including focus and announcements. */
import {
  loadKeymap,
  resetKeymap,
  saveKeymapData,
} from "@opensesame/app-core/lib/keymap/store.js";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { keymapSeams } from "../../../lib/keymap.js";
import { press, renderPanels, row, settle } from "./keybindings-test-kit.js";

afterEach(() => {
  cleanup();
  resetKeymap();
  vi.useRealTimers();
});

function renderChanged(key = "w") {
  saveKeymapData({ bindings: { [key]: "listing.next" }, macros: {} });
  renderPanels();
}

function focused(name: string | RegExp): HTMLElement {
  const button = screen.getByRole("button", { name });
  act(() => button.focus());
  return button;
}

const showChoice = () => screen.getByRole("combobox", { name: "Show" });
function resetAll() {
  const all = focused("Reset every key and macro");
  fireEvent.click(all);
  fireEvent.click(all);
}

describe("Focus after a reset", () => {
  const resetFailure = "The keymap could not be reset on this device.";
  const blockWrite = () =>
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });

  it("lands on the row's + when the row is still drawn", () => {
    renderChanged();
    fireEvent.click(focused("Reset Next row to its default keys"));
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Add a key for Next row",
    );
    expect(row("Next row").hasAttribute("data-changed")).toBe(false);
  });

  it("lands on the Show choice when the filter drops the row", () => {
    renderChanged();
    fireEvent.change(showChoice(), { target: { value: "changed" } });
    fireEvent.click(focused("Reset Next row to its default keys"));
    expect(document.activeElement).toBe(showChoice());
  });

  it("lands on the Show choice after Reset all", () => {
    renderChanged();
    resetAll();
    expect(document.activeElement).toBe(showChoice());
  });

  it("says so, and keeps the keymap, when storage will not take Reset all", () => {
    renderChanged();
    const remove = vi
      .spyOn(Storage.prototype, "removeItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    const set = blockWrite();
    resetAll();
    remove.mockRestore();
    set.mockRestore();
    expect(screen.getByRole("img", { name: resetFailure })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe(resetFailure);
    expect(loadKeymap().bindings).toEqual({ w: "listing.next" });
    expect(row("Next row").hasAttribute("data-changed")).toBe(true);
  });

  it("drops the refusal once the keymap changes, so a later edit leaves none on screen", () => {
    renderChanged();
    const set = blockWrite();
    resetAll();
    set.mockRestore();
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.click(focused("Reset Next row to its default keys"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("img", { name: resetFailure })).toBeNull();
  });

  it("does not take focus the person already moved", () => {
    renderChanged();
    const reset = screen.getByRole("button", {
      name: "Reset Next row to its default keys",
    });
    const find = screen.getByRole("searchbox", { name: "Find a command" });
    act(() => find.focus());
    fireEvent.click(reset);
    expect(document.activeElement).toBe(find);
  });
});

describe("A locked command whose key another command took", () => {
  it("draws the key struck, and offers nothing", () => {
    renderChanged("x");
    const trash = row("Move to trash");
    const key = within(trash).getByRole("img", {
      name: "x — taken by another command",
    });
    expect(key.className).toContain("keycap-btn--removed");
    expect(within(trash).queryByRole("button", { name: /x/ })).toBeNull();
  });

  it("draws an untouched key as bound", () => {
    renderPanels();
    const key = within(row("Move to trash")).getByRole("img", { name: "x" });
    expect(key.className).not.toContain("keycap-btn--removed");
  });
});

describe("The command count is announced once per change", () => {
  it("differs for a repeated count so a reader says it again", () => {
    renderPanels();
    const find = screen.getByRole("searchbox", { name: "Find a command" });
    const count = () => document.querySelector(".kb-count")?.textContent ?? "";
    fireEvent.change(find, { target: { value: "zzz" } });
    const first = count();
    fireEvent.change(find, { target: { value: "zzy" } });
    const second = count();
    expect(first.replace(/\u200B/g, "")).toBe("0 commands");
    expect(second.replace(/\u200B/g, "")).toBe("0 commands");
    expect(second).not.toBe(first);
  });
});

function clickRowButton(name: string) {
  fireEvent.click(within(row("Next row")).getByRole("button", { name }));
}

function openChange() {
  renderPanels();
  clickRowButton("Change j for Next row");
  return screen.getByRole("textbox", { name: /New key in place of j/ });
}

function openAdd() {
  vi.useFakeTimers();
  renderPanels();
  clickRowButton("Add a key for Next row");
}

function lapse() {
  act(() => {
    vi.advanceTimersByTime(keymapSeams.goTimeoutMs);
  });
}

describe("KeyCapture buttons on a browser that does not focus a button on press", () => {
  it("keeps focus in the field when Remove or Cancel is pressed", () => {
    openChange();
    for (const name of [/Remove j from Next row/, "Cancel"]) {
      const button = screen.getByRole("button", { name });
      expect(fireEvent.mouseDown(button)).toBe(false);
      expect(fireEvent.pointerDown(button)).toBe(false);
    }
  });

  it("still removes the key when the press blurred the field first", async () => {
    const input = openChange();
    const remove = screen.getByRole("button", {
      name: /Remove j from Next row/,
    });
    // Safari, iOS: the press blurs the field and relatedTarget is null.
    fireEvent.pointerDown(remove);
    fireEvent.mouseDown(remove);
    act(() => input.blur());
    await settle();
    fireEvent.click(remove);
    expect(loadKeymap().bindings).toEqual({ j: "nop" });
  });

  it("cancels once focus has really left, and not before", async () => {
    const input = openChange();
    act(() => input.blur());
    await settle();
    expect(screen.queryByRole("textbox", { name: /New key/ })).toBeNull();
    expect(loadKeymap().bindings).toEqual({});
  });

  it("stays open while focus is still in the field after a blur event", async () => {
    const input = openChange();
    // The window lost focus: the field is still the active element.
    fireEvent.blur(input);
    await settle();
    expect(screen.getByRole("textbox", { name: /New key/ })).toBeTruthy();
  });
});

describe("KeyCapture after a refusal", () => {
  it("clears on every identical refusal and records the next valid key", () => {
    openAdd();
    const field = () =>
      screen.getByRole<HTMLInputElement>("textbox", {
        name: "New key for Next row",
      });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      press("3");
      expect(field().value).toBe("3");
      lapse();
      expect(field().value).toBe("");
      expect(screen.getByRole("img", { name: /3 is fixed/ })).toBeTruthy();
    }
    press("w");
    lapse();
    expect(loadKeymap().bindings).toEqual({ w: "listing.next" });
  });
});

describe("KeyCapture announcing a refusal", () => {
  it("speaks every refusal, the same one again too, beside the mark", () => {
    openAdd();
    const seen: HTMLElement[] = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      press("3");
      lapse();
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toMatch(/3 is fixed/);
      expect(alert.className).toContain("visually-hidden");
      // A new node each time: a live region only speaks what is inserted.
      expect(seen).not.toContain(alert);
      seen.push(alert);
      expect(screen.getByRole("img", { name: /3 is fixed/ })).toBeTruthy();
    }
  });
});

describe("KeyCapture and Tab", () => {
  it.each([
    ["drops a half-typed sequence when Tab moves on", () => press("Tab")],
    [
      "drops it when focus moves to a key beside the field",
      () => focused("Cancel"),
    ],
  ] as const)("%s", (_title, move) => {
    openAdd();
    press("w");
    move();
    lapse();
    expect(loadKeymap().bindings).toEqual({});
  });
});

describe("KeyCapture's countdown hairline", () => {
  it("carries the keymap timeout as a custom property the stylesheet reads", () => {
    openAdd();
    press("w");
    const drain = document.querySelector<HTMLElement>(".kb-capture__drain");
    expect(drain?.style.getPropertyValue("--kb-drain-ms")).toBe(
      `${keymapSeams.goTimeoutMs}ms`,
    );
    // Not the property the global reduced-motion rule overrides.
    expect(drain?.style.animationDuration).toBe("");
  });
});
