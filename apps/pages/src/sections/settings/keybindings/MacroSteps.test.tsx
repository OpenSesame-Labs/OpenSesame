/** @vitest-environment jsdom */
import { MACRO_LIMITS } from "@opensesame/app-core/lib/keymap/config.js";
import {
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
import { afterEach, describe, expect, it } from "vitest";
import { press, renderPanels, row } from "./keybindings-test-kit.js";

afterEach(() => {
  cleanup();
  resetKeymap();
});

const addStep = "Add a step";
const record = "Record steps by pressing keys";

function openEditor(steps = 0) {
  renderPanels();
  fireEvent.click(screen.getByRole("button", { name: "New macro" }));
  const editor = screen.getByRole("form", { name: "New macro" });
  const view = within(editor);
  const button = (name: string) => view.getByRole("button", { name });
  const queryButton = (name: string) => view.queryByRole("button", { name });
  const command = (step: number) =>
    view.getByRole<HTMLSelectElement>("combobox", {
      name: `Command for step ${step}`,
    });
  for (let at = 0; at < steps; at++) fireEvent.click(button(addStep));
  return { editor, view, button, queryButton, command };
}

function withCommands() {
  const { view, button, command } = openEditor(3);
  ["listing.first", "listing.next", "listing.previous"].forEach((value, i) => {
    fireEvent.change(command(i + 1), { target: { value } });
  });
  function move(action: string, step: number, value: string, focus: string) {
    const control = button(action);
    act(() => control.focus());
    fireEvent.click(control);
    expect(command(step).value).toBe(value);
    expect(document.activeElement?.getAttribute("aria-label")).toBe(focus);
  }
  return { view, button, move };
}

describe("Macro steps after a move", () => {
  it("keeps focus on the same key of the step in its new place", () => {
    const { move } = withCommands();
    move("Move step 1 down", 2, "listing.first", "Move step 2 down");
    move("Move step 2 up", 1, "listing.first", "Move step 1 down");
  });

  it("falls to the other direction where the step reached an end", () => {
    const { move } = withCommands();
    move("Move step 2 down", 3, "listing.next", "Move step 3 up");
  });

  it("does not take focus the person already moved", () => {
    const { view, button } = withCommands();
    const name = view.getByLabelText("Name");
    const down = button("Move step 1 down");
    act(() => name.focus());
    fireEvent.click(down);
    expect(document.activeElement).toBe(name);
  });
});

describe("A macro's trigger", () => {
  it("is an icon that says when, beside the event's name as text", () => {
    saveKeymapData({
      bindings: {},
      macros: {
        triage: { on: "unlock", steps: ["listing.next"] },
      },
    });
    renderPanels();
    const trigger = within(row("@triage")).getByRole("img", {
      name: "Runs when the vault unlocks",
    });
    expect(trigger.textContent).toBe("unlock");
    expect(trigger.querySelector("svg")).toBeTruthy();
    expect(row("@triage").textContent).not.toMatch(/\bon unlock\b/);
  });
});

describe("A step whose command is no longer offered", () => {
  it("keeps showing the command it will save, not the first choice", () => {
    // An unavailable section can stay in a saved macro even after it leaves the menu.
    expect(
      saveKeymapData({
        bindings: {},
        macros: { away: { steps: ["section.gone-today"] } },
      }).ok,
    ).toBe(true);
    renderPanels();
    fireEvent.click(screen.getByRole("button", { name: "Edit @away" }));
    const select = screen.getByRole<HTMLSelectElement>("combobox", {
      name: "Command for step 1",
    });
    expect(select.value).toBe("section.gone-today");
    expect(select.selectedOptions[0]?.textContent).toBe("section.gone-today");
  });
});

describe("Leaving the step recorder with Tab", () => {
  it.each([
    ["Tab", false],
    ["Shift+Tab", true],
  ])(
    "%s keeps what was pressed as steps and stops recording",
    (_name, shiftKey) => {
      const { view, button, command } = openEditor();
      fireEvent.click(button(record));
      press("g", "g", "3", "j");
      const recorder = view.getByLabelText(/^Recording/);
      const allowed = fireEvent.keyDown(recorder, { key: "Tab", shiftKey });
      // The press is left alone, so the browser still moves focus.
      expect(allowed).toBe(true);
      expect(view.queryByLabelText(/^Recording/)).toBeNull();
      expect(command(1)).toHaveProperty("value", "listing.first");
      expect(command(2)).toHaveProperty("value", "listing.next");
      expect(
        view.getByRole("spinbutton", { name: "Times for step 2" }),
      ).toHaveProperty("value", "3");
    },
  );
});

// ADR 0158 keeps unavailable actions out of the keymap and macro editor.
describe("Keybindings keys that act", () => {
  const panelKey = (name: string) => screen.queryByRole("button", { name });
  const reset = () => panelKey("Reset every key and macro");

  it("draws no reset while nothing is changed, and no key anywhere is disabled", () => {
    renderPanels();
    expect(reset()).toBeNull();
    for (const button of screen.getAllByRole("button")) {
      expect(button, button.getAttribute("aria-label") ?? "").toHaveProperty(
        "disabled",
        false,
      );
    }
  });

  it("draws the reset once something is changed", () => {
    renderPanels();
    const name = "Single-character keys run commands";
    fireEvent.click(screen.getByRole("switch", { name }));
    expect(reset()).toHaveProperty("disabled", false);
  });

  it("moves focus into the editor that replaces New macro, and draws no second New macro", () => {
    const { view } = openEditor();
    expect(panelKey("New macro")).toBeNull();
    expect(document.activeElement).toBe(view.getByLabelText("Name"));
  });

  it("draws no move up for the first step and no move down for the last", () => {
    const { button, queryButton } = openEditor(1);
    expect(queryButton("Move step 1 up")).toBeNull();
    expect(queryButton("Move step 1 down")).toBeNull();
    fireEvent.click(button(addStep));
    expect(queryButton("Move step 1 up")).toBeNull();
    expect(button("Move step 1 down")).toBeTruthy();
    expect(button("Move step 2 up")).toBeTruthy();
    expect(queryButton("Move step 2 down")).toBeNull();
  });

  it("draws no add or record key at the step limit, and keeps focus in the editor", () => {
    const { editor, button, queryButton } = openEditor(MACRO_LIMITS.steps - 1);
    const add = button(addStep);
    add.focus();
    fireEvent.click(add);
    expect(queryButton(addStep)).toBeNull();
    expect(queryButton(record)).toBeNull();
    expect(editor.contains(document.activeElement)).toBe(true);
    fireEvent.click(button("Remove step 1"));
    expect(button(addStep)).toBe(document.activeElement);
  });
});
