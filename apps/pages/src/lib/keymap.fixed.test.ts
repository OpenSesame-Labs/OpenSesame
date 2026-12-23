/** @vitest-environment jsdom */
/**
 * ADR 0156 guardrail: Tab, Shift+Tab, Enter, Escape and F6 keep the
 * keyboard-only road open. The model refuses them at read time; this proves
 * the handler holds even if the map it reads somehow carried them — its fixed
 * keys are read before the keymap is, so a stray binding can never win.
 */
import {
  resetKeymap,
  saveKeymap,
} from "@opensesame/app-core/lib/keymap/store.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  closeExplanation,
  explain,
  explanationSnapshot,
} from "./explain/explanation.js";
import {
  createKeymapHandler,
  currentBindings,
  keymapSeams,
  registerRailKeymap,
  registerVaultKeymap,
} from "./keymap.js";
import {
  press,
  rail,
  registerShellJumps,
  rowIn,
  targeted,
  vault,
} from "./keymap.test-harness.js";

/** Both listings and the handler, released after each case. */
const releases: (() => void)[] = [];
function shell() {
  const items = vault();
  const motion = rail();
  releases.push(registerVaultKeymap(items), registerRailKeymap(motion));
  const navigate = vi.fn();
  const handler = createKeymapHandler({ navigate, showHelp: vi.fn() });
  return { items, motion, navigate, handler };
}

/** One element, put on the page as it is written. */
function mark(html: string): Element {
  document.body.insertAdjacentHTML("beforeend", html);
  const node = document.body.lastElementChild;
  if (!node) throw new Error("nothing was drawn");
  return node;
}

afterEach(() => {
  for (const release of releases.splice(0)) release();
  closeExplanation();
  history.replaceState(null, "", "/");
  keymapSeams.bindings = null;
  resetKeymap();
  document.body.replaceChildren();
});

describe("a map that binds the fixed keys anyway", () => {
  it("still lets Escape, Tab, F6 and Enter do their own work", () => {
    const bound = new Map([
      ...currentBindings(null),
      ["Escape", "listing.next"],
      ["Tab", "listing.next"],
      ["Shift+Tab", "listing.next"],
      ["F6", "listing.next"],
      ["Enter", "listing.next"],
    ]);
    keymapSeams.bindings = () => bound;
    const items = vault();
    const motion = rail();
    const releases = [registerVaultKeymap(items), registerRailKeymap(motion)];
    const handler = createKeymapHandler({
      navigate: vi.fn(),
      showHelp: vi.fn(),
    });

    press(handler, "Escape");
    expect(items.closeSearch).toHaveBeenCalled();

    expect(press(handler, "Tab").defaultPrevented).toBe(false);
    expect(press(handler, "Tab", { shiftKey: true }).defaultPrevented).toBe(
      false,
    );

    press(handler, "F6");
    expect(motion.focus).toHaveBeenCalledOnce();

    press(handler, "Enter");
    expect(items.activate).toHaveBeenCalledOnce();

    expect(items.next).not.toHaveBeenCalled();
    // Sanity: the map really did carry them, and an ordinary key still works.
    expect(bound.get("Enter")).toBe("listing.next");
    press(handler, "j");
    expect(items.next).toHaveBeenCalledOnce();
    for (const release of releases) release();
  });
});

describe("the map in force", () => {
  it("is built once per listing, until a jump arrives", () => {
    const everywhere = currentBindings();
    const listing = currentBindings("vault");
    expect(currentBindings(null)).toBe(everywhere);
    expect(currentBindings("vault")).toBe(listing);
    expect(everywhere.has("g c")).toBe(false);

    releases.push(registerShellJumps());

    expect(currentBindings().get("g c")).toBe("section.connections");
    expect(currentBindings("vault").has("g c")).toBe(true);
  });
});

describe("the address bar's chord", () => {
  const chord = { ctrlKey: true };

  it("is given up on /claim alone, however the path ends", () => {
    mark('<input id="command-bar-input">');
    const { handler } = shell();
    for (const [path, taken] of [
      ["/claim", false],
      ["/claim//", false],
      ["/claims", true],
      ["/claim/other", true],
    ] as const) {
      history.replaceState(null, "", path);
      expect(press(handler, "l", chord).defaultPrevented, path).toBe(taken);
    }
  });

  it("leaves every other key its meaning on /claim", () => {
    history.replaceState(null, "", "/claim");
    const { items, handler } = shell();
    keymapSeams.bindings = () =>
      new Map([...currentBindings(), ["Control+L", "item.favorite"]]);
    press(handler, "l");
    expect(items.enter).toHaveBeenCalledOnce();
    press(handler, "d", chord);
    expect(items.page).toHaveBeenCalledOnce();
    press(handler, "L", { ctrlKey: true, shiftKey: true });
    expect(items.favorite).toHaveBeenCalledOnce();
  });

  it("drops a half-typed g when the browser takes it", () => {
    history.replaceState(null, "", "/claim");
    const { items, handler } = shell();
    press(handler, "g");
    press(handler, "l", chord);
    press(handler, "g");
    expect(items.first).not.toHaveBeenCalled();
  });

  it("stays Cmd-l's when a person takes Ctrl-l away", () => {
    const bar = mark('<input id="command-bar-input">');
    const { handler } = shell();
    const saved = saveKeymap({
      bindings: { "Control+l": "nop" },
      macros: {},
      singleKeys: true,
    });
    expect(saved.ok).toBe(true);
    press(handler, "l", chord);
    expect(document.activeElement).not.toBe(bar);
    press(handler, "l", { metaKey: true });
    expect(document.activeElement).toBe(bar);
  });
});

describe("Escape belongs to what is open", () => {
  it("closes an explanation first, then leaves the pane", () => {
    const { items, handler } = shell();
    expect(explain(mark('<button aria-label="Copy"></button>'))).toBe(true);
    press(handler, "j");
    expect(explanationSnapshot()).not.toBeNull();
    expect(press(handler, "Escape").defaultPrevented).toBe(true);
    expect(explanationSnapshot()).toBeNull();
    expect(items.closeSearch).not.toHaveBeenCalled();
    press(handler, "Escape");
    expect(items.closeSearch).toHaveBeenCalledOnce();
  });

  it.each([
    ["a live tour", '<div class="coach"></div>'],
    ["a status sentence", '<div class="status-bubble"></div>'],
  ])("is left to %s, which leaves other keys alone", (_name, html) => {
    const { items, handler } = shell();
    mark(html);
    expect(press(handler, "Escape").defaultPrevented).toBe(false);
    expect(items.closeSearch).not.toHaveBeenCalled();
    press(handler, "j");
    expect(items.next).toHaveBeenCalledOnce();
  });

  it("is left to a menu that closes itself", () => {
    const { items, handler } = shell();
    const event = targeted(handler, "Escape", mark('<div role="menu"></div>'));
    expect(event.defaultPrevented).toBe(false);
    expect(items.closeSearch).not.toHaveBeenCalled();
  });

  it("drops a half-typed g", () => {
    const { items, handler } = shell();
    press(handler, "g");
    press(handler, "Escape");
    press(handler, "g");
    expect(items.first).not.toHaveBeenCalled();
  });
});

describe("what a control keeps", () => {
  it("is every key while it records one", () => {
    const { items, handler } = shell();
    targeted(handler, "j", mark("<div data-key-capture></div>"));
    expect(items.next).not.toHaveBeenCalled();
  });

  it.each([
    "Enter",
    " ",
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
    "Home",
    "End",
  ])("is %j on a tab inside a listing, and nothing else", (key) => {
    const { items, handler } = shell();
    const tab = rowIn("vtree__rows");
    tab.setAttribute("role", "tab");
    expect(targeted(handler, key, tab).defaultPrevented).toBe(false);
    targeted(handler, "j", tab);
    expect(items.next).toHaveBeenCalledOnce();
  });
});

describe("counts and fixed keys", () => {
  it("keeps a count across a bare Shift, and takes none with Control", () => {
    const { items, handler } = shell();
    press(handler, "5");
    press(handler, "Shift", { shiftKey: true });
    press(handler, "j");
    expect(items.next).toHaveBeenLastCalledWith(5);
    press(handler, "5", { ctrlKey: true });
    press(handler, "j");
    expect(items.next).toHaveBeenLastCalledWith(1);
  });

  it("focuses the listing for an Enter pressed outside it only", () => {
    const { items, handler } = shell();
    targeted(handler, "Enter", rowIn("vtree__rows"));
    expect(items.focus).not.toHaveBeenCalled();
    press(handler, "Enter");
    expect(items.focus).toHaveBeenCalledOnce();
    expect(items.activate).toHaveBeenCalledTimes(2);
  });

  it("leaves F6 to the browser when there is no listing to go to", () => {
    const handler = createKeymapHandler({
      navigate: vi.fn(),
      showHelp: vi.fn(),
    });
    expect(press(handler, "F6").defaultPrevented).toBe(false);
    const { focus: _focus, ...still } = rail();
    releases.push(registerRailKeymap(still));
    expect(press(handler, "F6").defaultPrevented).toBe(false);
    press(handler, "Enter");
    expect(still.activate).toHaveBeenCalledOnce();
  });

  it("replays a recorded jump through the shell's own navigation", () => {
    const { navigate, handler } = shell();
    const steps = [{ command: "section.settings", count: 1 }];
    const saved = saveKeymap({
      bindings: {},
      macros: { "q-a": { steps } },
      singleKeys: true,
    });
    expect(saved.ok).toBe(true);
    press(handler, "@");
    press(handler, "a");
    expect(navigate).toHaveBeenCalledWith("/settings");
  });
});
