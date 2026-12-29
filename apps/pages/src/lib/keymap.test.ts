/** @vitest-environment jsdom */
import { JOIN_COMMAND_PATH } from "@opensesame/app-core/lib/command-bar/types.js";
import {
  currentKeybindings,
  persistKeybindings,
  resetLiveKeybindings,
} from "@opensesame/app-core/lib/configuration/nav-persist.js";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  createKeymapHandler,
  registerRailKeymap,
  registerVaultKeymap,
  typing,
} from "./keymap.js";
import {
  press,
  rail as railTarget,
  registerShellJumps,
  resetKeymapDom,
  targeted,
  vault as vaultTarget,
} from "./keymap.test-harness.js";

afterEach(resetKeymapDom);

function shortcuts() {
  const navigate = vi.fn();
  const handler = createKeymapHandler({ navigate, showHelp: vi.fn() });
  const key = (name: string, init?: KeyboardEventInit) =>
    press(handler, name, init);
  const type = (keys: string) => {
    for (const char of keys) key(char);
  };
  return { navigate, handler, key, type };
}

function listing(tree = vaultTarget()) {
  onTestFinished(registerVaultKeymap(tree));
  return { tree, ...shortcuts() };
}

function withRail(tree = vaultTarget()) {
  const rail = railTarget();
  onTestFinished(registerRailKeymap(rail));
  return { ...listing(tree), rail };
}

function fromRail(key: string) {
  const { tree, rail, handler } = withRail();
  const nav = document.createElement("nav");
  nav.className = "railtree";
  const row = document.createElement("a");
  nav.append(row);
  document.body.append(nav);
  window.addEventListener("keydown", handler);
  try {
    row.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  } finally {
    window.removeEventListener("keydown", handler);
  }
  return { tree, rail };
}

function searchInput(handler: (event: KeyboardEvent) => void) {
  const input = document.createElement("input");
  input.addEventListener("keydown", handler);
  document.body.append(input);
  input.dispatchEvent(
    new KeyboardEvent("keydown", { key: "j", bubbles: true }),
  );
}

function modal() {
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  document.body.append(dialog);
  return dialog;
}

function switchToVault() {
  const { tree, rail } = fromRail("F6");
  expect(tree.focus).toHaveBeenCalledOnce();
  expect(rail.focus).not.toHaveBeenCalled();
}

function fallThrough() {
  const { tree, type } = listing();
  type("gk");
  expect(tree.first).not.toHaveBeenCalled();
  expect(tree.previous).toHaveBeenCalledWith(1);
}

describe("application keymap", () => {
  it("moves to the rail from an empty vault toolbar and keeps New available", () => {
    const { tree, rail, key } = withRail(vaultTarget({ hasRows: () => false }));
    key("ArrowDown");
    expect(rail.focus).toHaveBeenCalledOnce();
    expect(rail.next).toHaveBeenCalledOnce();
    expect(tree.next).not.toHaveBeenCalled();
    key("F6");
    expect(rail.focus).toHaveBeenCalledTimes(2);
    key("n");
    expect(tree.create).toHaveBeenCalledOnce();
  });

  it("drives the active vault tree and section jumps", () => {
    onTestFinished(registerShellJumps());
    const { tree, navigate, key, type } = listing();
    type("jklhG");
    key("Enter");
    type("/yuexn.s");
    type("gg");
    type("ga");
    expect(tree.next).toHaveBeenCalledOnce();
    expect(tree.previous).toHaveBeenCalledOnce();
    expect(tree.first).toHaveBeenCalledOnce();
    expect(tree.last).toHaveBeenCalledOnce();
    expect(tree.share).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith("/access");
  });

  it("ignores typing and modal ceremonies", () => {
    const { tree, handler } = listing();
    searchInput(handler);
    modal();
    handler(new KeyboardEvent("keydown", { key: "j" }));
    expect(tree.next).not.toHaveBeenCalled();
  });

  it("drives the rail when no vault tree is bound", () => {
    const rail = railTarget();
    onTestFinished(registerRailKeymap(rail));
    const { handler } = shortcuts();
    for (const key of ["ArrowDown", "ArrowUp", "j"]) press(handler, key);
    expect(rail.next).toHaveBeenCalledTimes(2);
    expect(rail.previous).toHaveBeenCalledOnce();
  });

  it("arrows on the rail walk the rail even with a vault tree bound", () => {
    const { tree, rail } = fromRail("ArrowDown");
    expect(rail.next).toHaveBeenCalledOnce();
    expect(tree.next).not.toHaveBeenCalled();
  });

  it("applies a vim count to motions and treats 0 as first", () => {
    const { tree, type } = listing();
    type("5j10k05GG");
    expect(tree.next).toHaveBeenCalledWith(5);
    expect(tree.previous).toHaveBeenCalledWith(10);
    expect(tree.first).toHaveBeenCalledOnce();
    expect(tree.toIndex).toHaveBeenCalledWith(4);
    expect(tree.last).toHaveBeenCalledOnce();
  });

  it("pages with ctrl and Home/End aliases", () => {
    const { tree, key } = listing();
    for (const letter of "dufb") key(letter, { ctrlKey: true });
    for (const name of ["PageDown", "H", "M", "L", "Home", "$", "Backspace"])
      key(name);
    expect(tree.page).toHaveBeenCalledWith(1, "half");
    expect(tree.page).toHaveBeenCalledWith(-1, "half");
    expect(tree.page).toHaveBeenCalledWith(1, "full");
    expect(tree.page).toHaveBeenCalledWith(-1, "full");
    expect(tree.page).toHaveBeenCalledTimes(5);
    expect(tree.edge).toHaveBeenCalledWith("high");
    expect(tree.edge).toHaveBeenCalledWith("mid");
    expect(tree.edge).toHaveBeenCalledWith("low");
    expect(tree.first).toHaveBeenCalledOnce();
    expect(tree.last).toHaveBeenCalledOnce();
    expect(tree.parent).toHaveBeenCalledOnce();
  });

  it("F6 switches listings when a tree holds the keyboard", switchToVault);

  it("treats a failed g chord as the second key", fallThrough);

  it("repeats a page motion by the pending count", () => {
    const { tree, key } = listing();
    key("3");
    key("d", { ctrlKey: true });
    expect(tree.page).toHaveBeenCalledTimes(3);
    expect(tree.page).toHaveBeenCalledWith(1, "half");
  });

  it("drops a stale g chord so the next key is itself", () => {
    vi.useFakeTimers();
    const { tree, key } = listing();
    key("g");
    vi.advanceTimersByTime(600);
    key("k");
    expect(tree.first).not.toHaveBeenCalled();
    expect(tree.previous).toHaveBeenCalledWith(1);
  });

  // SURFACE-09: the shell owns g c only while the capability is registered.
  it("g c is a silent no-op until a capability registers the jump", () => {
    const { navigate, key, type } = listing();
    key("g");
    const swallowed = key("c");
    expect(navigate).not.toHaveBeenCalled();
    expect(swallowed.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(document.body);
    const revoke = registerShellJumps();
    try {
      type("gc");
      expect(navigate).toHaveBeenCalledWith("/connections");
    } finally {
      revoke();
    }
    navigate.mockClear();
    type("gc");
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe("typing", () => {
  it("ADV-12: a textarea counts as typing", () => {
    const area = document.createElement("textarea");
    document.body.appendChild(area);
    expect(typing(area)).toBe(true);
    area.remove();
  });
});

describe("listing keymap journey", () => {
  it(
    "Given both listings, When the rail holds the keyboard and they press F6, Then the vault listing is focused",
    switchToVault,
  );

  it("Given the vault listing, When they type 5G, Then the cursor goes to the fifth row", () => {
    const { tree, type } = listing();
    type("5G");
    expect(tree.toIndex).toHaveBeenCalledWith(4);
    expect(tree.last).not.toHaveBeenCalled();
  });

  it(
    "Given a g chord, When they press k instead of a section, Then k still moves",
    fallThrough,
  );

  it("Given they are typing a search, When they press j, Then the listing does not move", () => {
    const { tree, handler } = listing();
    searchInput(handler);
    expect(tree.next).not.toHaveBeenCalled();
  });
});

describe("live keybinding overlay", () => {
  afterEach(() => {
    resetLiveKeybindings();
  });
  it("remaps an existing action and still runs it after reload from storage", () => {
    expect(persistKeybindings({ w: "item.edit", j: "item.edit" }).ok).toBe(
      true,
    );
    const stored = JSON.stringify(currentKeybindings());
    resetLiveKeybindings();
    expect(persistKeybindings(JSON.parse(stored)).ok).toBe(true);
    const { tree, key } = listing();
    key("w");
    expect(tree.edit).toHaveBeenCalledOnce();
    expect(tree.next).not.toHaveBeenCalled();
    key("j");
    expect(tree.edit).toHaveBeenCalledTimes(2);
    expect(tree.next).not.toHaveBeenCalled();
  });
});

describe("chaos — listing keymap under overlapping input", () => {
  it("chaos: a digit run longer than the cap still moves a bounded count", () => {
    const { tree, type } = listing();
    type("9999999j");
    expect(tree.next).toHaveBeenCalledWith(999);
  });
  it("chaos: g times out while a count is pending, then k uses the count", () => {
    vi.useFakeTimers();
    const { tree, key, type } = listing();
    type("4g");
    vi.advanceTimersByTime(600);
    key("k");
    expect(tree.first).not.toHaveBeenCalled();
    expect(tree.previous).toHaveBeenCalledWith(4);
  });
  it("chaos: a dialog popping up mid-chord discards g and the count", () => {
    const { tree, key, type } = listing();
    type("8g");
    const dialog = modal();
    key("j");
    expect(tree.next).not.toHaveBeenCalled();
    expect(tree.first).not.toHaveBeenCalled();
    dialog.remove();
    key("j");
    expect(tree.next).toHaveBeenCalledWith(1);
  });
  it("chaos: defaultPrevented and a live g timer do not double-fire first", () => {
    vi.useFakeTimers();
    const { tree, key, handler } = listing();
    key("g");
    const blocked = new KeyboardEvent("keydown", {
      key: "g",
      cancelable: true,
    });
    blocked.preventDefault();
    handler(blocked);
    vi.advanceTimersByTime(600);
    key("j");
    expect(tree.first).not.toHaveBeenCalled();
    expect(tree.next).toHaveBeenCalledWith(1);
  });
  it("chaos: Tab while neither listing is focused is left to the browser", () => {
    const { tree, rail, key } = withRail();
    expect(key("Tab").defaultPrevented).toBe(false);
    expect(tree.focus).not.toHaveBeenCalled();
    expect(rail.focus).not.toHaveBeenCalled();
  });
  it("chaos: Ctrl-c is not stolen from the browser", () => {
    const { tree, key } = listing();
    expect(key("c", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(tree.page).not.toHaveBeenCalled();
  });
});

describe("join keymap", () => {
  it("g then j opens join", () => {
    const { navigate, type } = shortcuts();
    type("gj");
    expect(navigate).toHaveBeenCalledWith(JOIN_COMMAND_PATH);
  });
});

describe("claim route keymap", () => {
  it("on /claim Ctrl-l and Cmd-l stay with the browser address bar", () => {
    onTestFinished(() => history.replaceState(null, "", "/"));
    document.body.innerHTML = '<input id="command-bar-input" />';
    const field = document.createElement("input");
    document.body.append(field);
    const { handler } = shortcuts();
    for (const [path, target, modifiers] of [
      ["/claim", field, { ctrlKey: true }],
      ["/claim", field, { metaKey: true }],
      ["/claim", document.body, { ctrlKey: true }],
      ["/OpenSesame/claim", field, { ctrlKey: true }],
    ] as const) {
      history.replaceState(null, "", path);
      expect(targeted(handler, "l", target, modifiers).defaultPrevented).toBe(
        false,
      );
      expect(document.activeElement?.id).not.toBe("command-bar-input");
    }
    history.replaceState(null, "", "/claim");
    expect(press(handler, ":").defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe("command-bar-input");
    history.replaceState(null, "", "/vault");
    expect(
      targeted(handler, "l", field, { ctrlKey: true }).defaultPrevented,
    ).toBe(true);
    expect(document.activeElement?.id).toBe("command-bar-input");
  });
});
