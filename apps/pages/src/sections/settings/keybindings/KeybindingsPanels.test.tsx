/** @vitest-environment jsdom */
import { ownMacro } from "@opensesame/app-core/lib/keymap/macros.js";
import {
  loadKeymap,
  resetKeymap,
  saveKeymapData,
} from "@opensesame/app-core/lib/keymap/store.js";
import { isMountedGuideTarget } from "@opensesame/app-core/tutorial/registry/targets.js";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { keymapSeams } from "../../../lib/keymap.js";
import { press, renderPanels, row } from "./keybindings-test-kit.js";

const click = fireEvent.click;
const button = (label: string, name: string) =>
  within(row(label)).getByRole("button", { name });
const add = (label: string, where = "") =>
  click(button(label, `Add a key for ${label}${where}`));

const role = (kind: string, name: string | RegExp) =>
  screen.getByRole(kind, { name });
const remove = (name: RegExp) => click(role("button", name));
function timedPanels() {
  vi.useFakeTimers();
  renderPanels();
}
function capture(...keys: string[]) {
  press(...keys);
  act(() => {
    vi.advanceTimersByTime(keymapSeams.goTimeoutMs);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  resetKeymap();
  vi.useRealTimers();
});

describe("Settings › Keybindings › Keymap", () => {
  it("draws every command with its keys, grouped, with the fixed keys locked", () => {
    renderPanels();
    expect(role("heading", "Keymap")).toBeTruthy();
    expect(button("Next row", "Change j for Next row")).toBeTruthy();
    // A command that asks before it acts shows its key and offers no other.
    const trash = row("Move to trash");
    expect(
      within(trash).queryByRole("button", { name: /Add a key/ }),
    ).toBeNull();
    expect(within(trash).getByRole("img", { name: "x" })).toBeTruthy();
    expect(role("heading", "Fixed")).toBeTruthy();
  });

  it("lists the Menu key among the fixed keys beside Shift-F10", () => {
    renderPanels();
    const actions = row("Actions for the row");
    const caps = [...actions.querySelectorAll("kbd")].map(
      (kbd) => kbd.textContent,
    );
    expect(caps).toEqual(["Shift-F10", "Shift-Enter", "Menu"]);
  });

  it("records a new key by pressing it, and keeps it after the timeout", () => {
    timedPanels();
    add("Next row");
    expect(document.activeElement).toBe(
      role("textbox", "New key for Next row"),
    );
    capture("w");
    expect(loadKeymap().bindings).toEqual({ w: "listing.next" });
    const added = button("Next row", "Change w for Next row");
    expect(added.className).toContain("keycap-btn--user");
    expect(row("Next row").hasAttribute("data-changed")).toBe(true);
  });

  it("records a sequence, and Escape leaves everything as it was", () => {
    timedPanels();
    add("Edit");
    capture(" ", "e");
    expect(loadKeymap().bindings).toEqual({ "Space e": "item.edit" });
    add("Edit");
    press("q", "Escape");
    expect(loadKeymap().bindings).toEqual({ "Space e": "item.edit" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Add a key for Edit",
    );
  });

  const swapPrompt = () => within(role("group", "k is taken by Previous row"));
  function requestSwap() {
    timedPanels();
    click(button("Next row", "Change j for Next row"));
    capture("k");
    return swapPrompt().getByRole("button", {
      name: "Swap: Previous row takes the key you replaced",
    });
  }

  it("names what holds a taken key, and swaps it on request", () => {
    click(requestSwap());
    expect(loadKeymap().bindings).toEqual({
      j: "listing.previous",
      k: "listing.next",
    });
  });

  it("shows a refused swap in the prompt, and keeps the keymap as it was", () => {
    const swap = requestSwap();
    const set = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("quota");
      });
    click(swap);
    set.mockRestore();
    const message = "The keymap could not be saved on this device.";
    expect(swapPrompt().getByRole("img", { name: message })).toBeTruthy();
    expect(swapPrompt().getByRole("alert").textContent).toBe(message);
    expect(loadKeymap().bindings).toEqual({});
  });

  it("refuses a fixed key in place, and keeps recording", () => {
    renderPanels();
    add("Next row");
    press("5", "Enter");
    expect(role("img", /5 is fixed: Count/)).toBeTruthy();
    expect(loadKeymap().bindings).toEqual({});
  });

  it("finds a command by pressing its keys", () => {
    renderPanels();
    click(role("button", "Find by pressing keys"));
    press("g", "s");
    expect(screen.getByText(/^1 command/)).toBeTruthy();
    expect(row("Settings")).toBeTruthy();
  });

  it("turns single-character keys off with one switch", () => {
    renderPanels();
    click(role("switch", "Single-character keys run commands"));
    expect(loadKeymap().singleKeys).toBe(false);
  });
});

describe("Settings › Keybindings › tutorial target", () => {
  it("leaves the category link the one owner of settings.keybindings", () => {
    // The Keybindings tab link carries the target; a panel-wrapping one made
    // every click inside the editor read as activating the tab.
    renderPanels();
    expect(isMountedGuideTarget("settings.keybindings")).toBe(false);
    expect(
      document.querySelector('[data-guide-target="settings.keybindings"]'),
    ).toBeNull();
  });
});

describe("Settings › Keybindings › Macros", () => {
  function newMacro(value: string) {
    renderPanels();
    click(role("button", "New macro"));
    const editor = within(role("form", "New macro"));
    fireEvent.change(editor.getByLabelText("Name"), { target: { value } });
    return editor;
  }
  it("lets a macro take a name that is also an object member", () => {
    const editor = newMacro("constructor");
    // Free on an empty keymap: `constructor` is not "already a macro".
    expect(editor.queryByRole("img", { name: /already a macro/ })).toBeNull();
    click(editor.getByRole("button", { name: "Add a step" }));
    click(editor.getByRole("button", { name: "Save macro" }));
    expect(ownMacro(loadKeymap().macros, "constructor")?.steps).toHaveLength(1);
  });

  it("records steps from keys, runs on an event, and saves whole", () => {
    const editor = newMacro("triage");
    fireEvent.change(editor.getByLabelText("Runs when"), {
      target: { value: "unlock" },
    });
    click(
      editor.getByRole("button", {
        name: "Record steps by pressing keys",
      }),
    );
    press("g", "g", "3", "j", "y", "Enter");
    // `y` copies a secret: an event may never run it, so it was left out.
    expect(
      editor.getByRole("img", { name: /Left out: item.copy-secret/ }),
    ).toBeTruthy();
    click(editor.getByRole("button", { name: "Save macro" }));
    expect(loadKeymap().macros.triage).toEqual({
      on: "unlock",
      steps: [
        { command: "listing.first", count: 1 },
        { command: "listing.next", count: 3 },
      ],
    });
    expect(row("@triage")).toBeTruthy();
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Edit @triage",
    );
  });
});

describe("Unavailable bindings", () => {
  function unavailable() {
    saveKeymapData({
      bindings: { "g c": "section.connections" },
      macros: {},
      contexts: { vault: { z: "section.connections" } },
    });
    renderPanels();
  }

  it("lists a key for a command this plan lacks, before Fixed", () => {
    unavailable();
    const heading = role("heading", "Unavailable");
    const section = heading.closest("section");
    if (!section) throw new Error("no group");
    const group = within(section);
    expect(group.getAllByText("section.connections")).toHaveLength(2);
    expect(
      group.getAllByRole("img", {
        name: "section.connections is not available on this plan",
      }),
    ).toHaveLength(2);
    expect(
      group.getByRole("img", { name: /^z .*in the vault list$/ }),
    ).toBeTruthy();
    const headings = screen
      .getAllByRole("heading", { level: 3 })
      .map((item) => item.textContent);
    expect(headings.indexOf("Unavailable")).toBe(headings.length - 2);
    expect(headings.at(-1)).toBe("Fixed");
  });

  it("removes one with its icon key, and the group goes with the last", () => {
    unavailable();
    remove(/^Remove z .*in the vault list from section.connections/);
    expect(loadKeymap().contexts).toBeUndefined();
    expect(loadKeymap().bindings).toEqual({ "g c": "section.connections" });
    remove(/^Remove g .*c from section.connections/);
    expect(loadKeymap().bindings).toEqual({});
    expect(screen.queryByRole("heading", { name: "Unavailable" })).toBeNull();
  });

  it("is absent when nothing is unavailable", () => {
    renderPanels();
    expect(screen.queryByRole("heading", { name: "Unavailable" })).toBeNull();
  });
});
