/** @vitest-environment jsdom */
/** Settings › Keybindings › Keymap by scope, and its Unavailable group (ADR 0156 §6). */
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
import { press, renderPanels, row } from "./keybindings-test-kit.js";

function chooseScope(label: string) {
  fireEvent.change(screen.getByRole("combobox", { name: "Keys that hold" }), {
    target: { value: label },
  });
}

function record(label: string, key: string, where = "") {
  fireEvent.click(
    within(row(label)).getByRole("button", {
      name: `Add a key for ${label}${where}`,
    }),
  );
  press(key);
  act(() => {
    vi.advanceTimersByTime(keymapSeams.goTimeoutMs);
  });
}

afterEach(() => {
  cleanup();
  resetKeymap();
  vi.useRealTimers();
});

describe("Keymap scope", () => {
  it("offers everywhere, the vault list and the rail, beside the view filter", () => {
    renderPanels();
    const scope = screen.getByRole("combobox", { name: "Keys that hold" });
    expect(scope.className).toContain("head-filter");
    expect(
      within(scope)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["everywhere", "in the vault list", "in the rail"]);
    expect(screen.getByRole("combobox", { name: "Show" })).toBeTruthy();
  });

  it("records a key into the chosen scope only, marked as scoped", () => {
    vi.useFakeTimers();
    renderPanels();
    chooseScope("vault");
    record("Edit", "w", " in the vault list");
    expect(loadKeymap().bindings).toEqual({});
    expect(loadKeymap().contexts).toEqual({ vault: { w: "item.edit" } });
    const cap = within(row("Edit")).getByRole("button", {
      name: "Change w for Edit in the vault list",
    });
    expect(cap.className).toContain("keycap-btn--scoped");
    expect(cap.getAttribute("title")).toContain("in the vault list");
    chooseScope("everywhere");
    expect(
      within(row("Edit")).queryByRole("button", { name: /Change w for/ }),
    ).toBeNull();
    chooseScope("rail");
    expect(
      within(row("Edit")).queryByRole("button", { name: /Change w for/ }),
    ).toBeNull();
  });

  it("shows global keys in a scope, and a key struck there as struck", () => {
    renderPanels();
    chooseScope("rail");
    expect(
      within(row("Next row")).getByRole("button", {
        name: "Change j for Next row",
      }),
    ).toBeTruthy();
    fireEvent.click(
      within(row("Next row")).getByRole("button", {
        name: "Change j for Next row",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Remove j from Next row/ }),
    );
    expect(loadKeymap().contexts).toEqual({ rail: { j: "nop" } });
    expect(loadKeymap().bindings).toEqual({});
    const struck = within(row("Next row")).getByRole("button", {
      name: "Restore j for Next row in the rail",
    });
    expect(struck.className).toContain("keycap-btn--removed");
    fireEvent.click(struck);
    expect(loadKeymap().contexts).toBeUndefined();
  });

  it("finds a conflict against the scope's own keymap, and swaps within it", () => {
    vi.useFakeTimers();
    saveKeymapData({
      bindings: {},
      macros: {},
      contexts: { vault: { w: "item.edit" } },
    });
    renderPanels();
    chooseScope("vault");
    fireEvent.click(
      within(row("Next row")).getByRole("button", {
        name: "Add a key for Next row in the vault list",
      }),
    );
    press("w");
    act(() => {
      vi.advanceTimersByTime(keymapSeams.goTimeoutMs);
    });
    const prompt = screen.getByRole("group", { name: "w is taken by Edit" });
    fireEvent.click(
      within(prompt).getByRole("button", { name: /Replace|Take/ }),
    );
    expect(loadKeymap().contexts?.vault).toEqual({ w: "listing.next" });
    expect(loadKeymap().bindings).toEqual({});
  });

  it("does not see a vault-only key as a conflict in the rail", () => {
    vi.useFakeTimers();
    saveKeymapData({
      bindings: {},
      macros: {},
      contexts: { vault: { w: "item.edit" } },
    });
    renderPanels();
    chooseScope("rail");
    record("Next row", "w", " in the rail");
    expect(screen.queryByRole("group", { name: /is taken by/ })).toBeNull();
    expect(loadKeymap().contexts).toEqual({
      vault: { w: "item.edit" },
      rail: { w: "listing.next" },
    });
  });

  it("resets one command in the scope it is shown in", () => {
    saveKeymapData({
      bindings: { W: "item.edit" },
      macros: {},
      contexts: { vault: { w: "item.edit" } },
    });
    renderPanels();
    chooseScope("vault");
    fireEvent.click(
      within(row("Edit")).getByRole("button", {
        name: "Reset Edit to its default keys",
      }),
    );
    expect(loadKeymap().contexts).toBeUndefined();
    expect(loadKeymap().bindings).toEqual({ W: "item.edit" });
  });

  it("filters to what changed in the chosen scope", () => {
    saveKeymapData({
      bindings: {},
      macros: {},
      contexts: { vault: { w: "item.edit" } },
    });
    renderPanels();
    fireEvent.change(screen.getByRole("combobox", { name: "Show" }), {
      target: { value: "changed" },
    });
    expect(
      screen.queryByText("Edit", { selector: ".kb-row__label" }),
    ).toBeNull();
    chooseScope("vault");
    expect(row("Edit").hasAttribute("data-changed")).toBe(true);
  });
});

describe("Macro keys by scope", () => {
  const withScopedMacroKey = () =>
    saveKeymapData({
      bindings: {},
      macros: { triage: { steps: ["listing.next"] } },
      contexts: { vault: { w: "macro.triage" } },
    });

  it("shows a key a listing binds to a macro in that listing, not everywhere", () => {
    withScopedMacroKey();
    renderPanels();
    expect(
      within(row("@triage")).queryByRole("button", { name: /Change w for/ }),
    ).toBeNull();
    chooseScope("vault");
    const cap = within(row("@triage")).getByRole("button", {
      name: "Change w for @triage in the vault list",
    });
    expect(cap.className).toContain("keycap-btn--scoped");
    chooseScope("rail");
    expect(
      within(row("@triage")).queryByRole("button", { name: /Change w for/ }),
    ).toBeNull();
  });

  it("edits the scoped key of a macro and records new ones into the scope", () => {
    vi.useFakeTimers();
    withScopedMacroKey();
    renderPanels();
    chooseScope("vault");
    record("@triage", "Z", " in the vault list");
    expect(loadKeymap().contexts?.vault).toEqual({
      w: "macro.triage",
      Z: "macro.triage",
    });
    expect(loadKeymap().bindings).toEqual({});
    fireEvent.click(
      within(row("@triage")).getByRole("button", {
        name: "Change w for @triage in the vault list",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Remove w from @triage/ }),
    );
    expect(loadKeymap().contexts?.vault).toEqual({ Z: "macro.triage" });
  });
});
