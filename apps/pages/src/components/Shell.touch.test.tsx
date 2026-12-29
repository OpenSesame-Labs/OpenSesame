/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { loadTheme, setTheme } from "../lib/theme.js";
import { stubPointer } from "../lib/use-narrow.test-support.js";
import { vaultHooksSeams } from "../lib/vault/hooks.js";
import { SupportProvider } from "../tutorial/session.js";
import { CommandBar, commandPlaceholder } from "./CommandBar.js";
import { touchTips } from "./EmptyTip.js";
import { MoreMenu } from "./MoreMenu.js";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderMenu() {
  stubPointer(true);
  render(
    <MemoryRouter>
      <SupportProvider>
        <MoreMenu />
      </SupportProvider>
    </MemoryRouter>,
  );
  return screen.getByRole("button", { name: /^More/ });
}

function menuRows(): string[] {
  fireEvent.click(renderMenu());
  return screen
    .getAllByRole("button")
    .map((row) => row.querySelector(".more__name")?.textContent ?? "")
    .filter((name) => name !== "");
}

describe("the ⋯ menu's rows", () => {
  it("lists Gestures under a finger, and Help is the other row", () => {
    const rows = menuRows();
    expect(rows).toContain("Gestures");
    expect(rows).toContain("Help");
    expect(rows).not.toContain("Keyboard shortcuts");
  });

  it("is the row the keymap tip's touch twin sends a finger to", () => {
    // The twin must name a row the menu really draws, and not the Help row,
    // which opens Support rather than the list of gestures.
    const rows = menuRows();
    const named = rows.filter((name) => touchTips.keymap.startsWith(name));
    expect(named).toEqual(["Gestures"]);
    expect(touchTips.keymap).not.toMatch(/^Help\b/);
  });
});

describe("the More key as a tutorial target", () => {
  it("is where the connections' state is read, before and after it opens", () => {
    const key = renderMenu();
    expect(key.getAttribute("data-guide-targets")).toContain(
      "shell.connectivity",
    );
    fireEvent.click(key);
    // The rows carry the id too; the key is still the first one pointed at.
    expect(
      document.querySelectorAll('[data-guide-targets~="shell.connectivity"]')
        .length,
    ).toBe(2);
  });
});

describe("appearance in the mobile menu", () => {
  it("selects Day, Night and System without closing the context menu", () => {
    menuRows();
    for (const [name, theme] of [
      ["Day", "light"],
      ["Night", "dark"],
      ["System", "system"],
    ] as const) {
      fireEvent.click(screen.getByRole("button", { name }));
      expect(loadTheme()).toBe(theme);
      expect(document.documentElement.getAttribute("data-theme")).toBe(
        theme === "system" ? null : theme,
      );
      expect(screen.getByRole("button", { name, pressed: true })).toBeTruthy();
      expect(screen.getByRole("dialog", { name: "More" })).toBeTruthy();
    }
    setTheme("system");
  });
});

function placeholder(): string | null {
  render(
    <MemoryRouter initialEntries={["/vault"]}>
      <CommandBar />
    </MemoryRouter>,
  );
  return screen
    .getByRole("combobox", { name: "Command" })
    .getAttribute("placeholder");
}

describe("the command bar's hint", () => {
  beforeEach(() => {
    const original = { ...vaultHooksSeams };
    onTestFinished(() => {
      Object.assign(vaultHooksSeams, original);
    });
    Object.assign(vaultHooksSeams, {
      useVault: () => ({ items: [], status: "unlocked" }),
      useCopySecret: () => async () => ({ ok: true as const, clearsInMs: 0 }),
    });
  });

  it("keeps the whole desktop line with a mouse", () => {
    stubPointer(false);
    expect(placeholder()).toBe(
      "Type a command or /help for keyboard and voice",
    );
  });

  it("says a short line a phone's field can show whole", () => {
    stubPointer(true);
    const hint = placeholder();
    expect(hint).toBe("Command · /help");
    // The 320px field is ~18 mono characters wide; the desktop line is cut.
    expect((hint ?? "").length).toBeLessThanOrEqual(18);
  });

  it("has a touch twin for the ask road too", () => {
    expect(commandPlaceholder(true, false)).toBe(
      "Ask or type a command · /help for examples",
    );
    expect(commandPlaceholder(true, true)).toBe("Ask · /help");
  });
});
