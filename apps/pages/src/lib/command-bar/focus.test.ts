/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { registerKeymapHelp } from "../keymap-help.js";
import { registerVaultKeymap } from "../keymap-targets.js";
import {
  focusCommandBar,
  handleCommandBarChord,
  registerCommandBarFill,
  registerCommandBarMic,
  searchInCommandBar,
  toggleCommandBarMic,
} from "./focus.js";
import { focusByLabel, runScreenCommand } from "./screen-command.js";

describe("command-bar focus chords", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("focusCommandBar selects the omnibox input", () => {
    document.body.innerHTML = '<input id="command-bar-input" value="hello" />';
    const input = document.getElementById("command-bar-input");
    expect(input).toBeInstanceOf(HTMLInputElement);
    focusCommandBar();
    expect(document.activeElement).toBe(input);
  });

  it("searchInCommandBar focuses the field and writes the search verb into it", () => {
    document.body.innerHTML = '<input id="command-bar-input" />';
    const fill = vi.fn();
    const stop = registerCommandBarFill(fill);
    searchInCommandBar();
    expect(document.activeElement?.id).toBe("command-bar-input");
    expect(fill).toHaveBeenCalledWith("/? ");
    stop();
    fill.mockClear();
    searchInCommandBar();
    expect(fill).not.toHaveBeenCalled();
  });

  it("searchInCommandBar does nothing where there is no command bar", () => {
    const fill = vi.fn();
    const stop = registerCommandBarFill(fill);
    searchInCommandBar();
    expect(fill).not.toHaveBeenCalled();
    stop();
  });

  it("Ctrl/Cmd+L focuses the command bar like a browser URL bar", () => {
    document.body.innerHTML = '<input id="command-bar-input" />';
    const ctrl = new KeyboardEvent("keydown", {
      key: "l",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    expect(handleCommandBarChord(ctrl)).toBe(true);
    expect(ctrl.defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe("command-bar-input");

    const meta = new KeyboardEvent("keydown", {
      key: "l",
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    expect(handleCommandBarChord(meta)).toBe(true);
  });

  it("registerCommandBarMic lets the keymap toggle listening", () => {
    const toggle = vi.fn();
    const stop = registerCommandBarMic(toggle);
    toggleCommandBarMic();
    expect(toggle).toHaveBeenCalledOnce();
    stop();
    toggleCommandBarMic();
    expect(toggle).toHaveBeenCalledOnce();
  });
});

function ports() {
  return { base: "/OpenSesame", navigate: vi.fn(), support: { open: vi.fn() } };
}

afterEach(() => document.body.replaceChildren());

describe("local screen commands", () => {
  it("opens an authored same-origin link by name without a click", () => {
    document.body.innerHTML =
      '<a href="/OpenSesame/vault/new/secret">Save private text</a>';
    const clicked = vi.fn();
    document.querySelector("a")?.addEventListener("click", clicked);
    const actions = ports();
    expect(runScreenCommand("Click save private text.", actions)?.ok).toBe(
      true,
    );
    expect(actions.navigate).toHaveBeenCalledWith("/vault/new/secret");
    expect(clicked).not.toHaveBeenCalled();
  });
  it("does not activate sensitive controls, external links, or unknown routes", () => {
    document.body.innerHTML = `<button>Approve</button>
      <a href="/OpenSesame/vault/new?password=private">Unknown query</a>
      <a href="https://example.org/OpenSesame/vault">External</a>
      <a href="/OpenSesame/settings" download>Download</a>
      <a href="/OpenSesame/vault" hidden>Hidden</a>
      <a href="/OpenSesame/vault" aria-disabled="true">Disabled</a>`;
    const actions = ports();
    const click = vi.fn();
    document.querySelector("button")?.addEventListener("click", click);
    for (const label of ["Approve", "Unknown query", "External", "Download"]) {
      expect(runScreenCommand(`press ${label}`, actions)?.message).toMatch(
        /focused/,
      );
      expect(document.activeElement?.textContent).toBe(label);
    }
    for (const label of ["Hidden", "Disabled"]) {
      expect(runScreenCommand(`press ${label}`, actions)?.ok).toBe(false);
    }
    expect(actions.navigate).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
  });
  it("respects the top modal while a voice result is settling", () => {
    const actions = ports();
    document.body.innerHTML =
      '<section role="dialog" aria-modal="true"><a href="/OpenSesame/vault">Vault</a></section>';
    runScreenCommand("click vault", actions);
    expect(runScreenCommand("open tutorials", actions)?.ok).toBe(false);
    expect(runScreenCommand("open settings", actions)?.ok).toBe(false);
    expect(actions.navigate).not.toHaveBeenCalled();
    expect(actions.support.open).not.toHaveBeenCalled();
  });
  it("opens help and moves the list through the same keyboard handlers", () => {
    const actions = ports();
    const show = vi.fn();
    const unregisterHelp = registerKeymapHelp(show);
    const target = {
      first: vi.fn(),
      last: vi.fn(),
      next: vi.fn(),
      previous: vi.fn(),
      focus: vi.fn(),
      activate: vi.fn(),
      enter: vi.fn(),
      parent: vi.fn(),
      search: vi.fn(),
      closeSearch: vi.fn(),
      copySecret: vi.fn(),
      copyUsername: vi.fn(),
      edit: vi.fn(),
      trash: vi.fn(),
      create: vi.fn(),
      favorite: vi.fn(),
      share: vi.fn(),
    };
    const unregisterList = registerVaultKeymap(target);
    try {
      for (const dir of ["first", "next", "previous", "last"] as const) {
        expect(runScreenCommand(`${dir} item`, actions)?.ok).toBe(true);
        expect(target[dir]).toHaveBeenCalledOnce();
      }
      expect(target.focus).toHaveBeenCalledTimes(4);
      expect(target.activate).not.toHaveBeenCalled();
      runScreenCommand("show keyboard shortcuts", actions);
      expect(show).toHaveBeenCalledOnce();
      runScreenCommand("open tutorials", actions);
      expect(actions.support.open).toHaveBeenCalledWith("tutorials");
    } finally {
      unregisterHelp();
      unregisterList();
    }
  });
});

describe("focus by visible or accessible label", () => {
  afterEach(() => document.body.replaceChildren());

  it("focuses a field or button without reading its value or activating it", () => {
    document.body.innerHTML = `<label for="address">Site address</label><input id="address">
      <button aria-label="Add item">Add</button>`;
    const input = document.querySelector("input");
    if (!input) throw new Error("missing input");
    const read = vi.spyOn(input, "value", "get");
    const click = vi.fn();
    const button = document.querySelector("button");
    button?.addEventListener("click", click);
    expect(focusByLabel("Focus site address.")?.ok).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(read).not.toHaveBeenCalled();
    for (const phrase of ["/focus add", "Focus add item"]) {
      expect(focusByLabel(phrase)?.ok).toBe(true);
      expect(document.activeElement).toBe(button);
    }
    expect(click).not.toHaveBeenCalled();
  });

  it("will not guess or match disabled, hidden, or background controls", () => {
    document.body.innerHTML = `<button>Outside</button><section role="dialog" aria-modal="true">
      <button hidden>Hidden</button><button disabled>Disabled</button>
      <button>Duplicate</button><button>Duplicate</button>
      <div inert><button>Hidden</button></div>
      <span id="label">Target</span><button aria-labelledby="label"></button></section>`;
    for (const phrase of [
      "Outside",
      "Hidden",
      "Disabled",
      "Duplicate",
      "button:first-child",
    ]) {
      expect(focusByLabel(`focus ${phrase}`)?.ok).toBe(false);
    }
    expect(focusByLabel("focus Target")?.ok).toBe(true);
    expect(document.activeElement?.getAttribute("aria-labelledby")).toBe(
      "label",
    );
    expect(focusByLabel("go to settings")).toBeNull();
  });
});
