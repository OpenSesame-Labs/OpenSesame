/** @vitest-environment jsdom */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  type ListingMotion,
  createKeymapHandler,
  focusRailListing,
  focusVaultListing,
  keymapSeams,
  registerKeymapHelp,
  registerRailKeymap,
  registerVaultKeymap,
  showKeymapHelp,
} from "./keymap.js";
import {
  listing,
  press,
  rail,
  railListing,
  railRow,
  registerShellJumps,
  resetKeymapDom,
  rowIn,
  shortcuts,
  targeted,
  vault,
  withRail,
} from "./keymap.test-harness.js";

let revokeShell = () => {};
beforeAll(() => {
  revokeShell = registerShellJumps();
});
afterAll(() => revokeShell());
afterEach(resetKeymapDom);

describe("registration identity", () => {
  function replacement<T extends ListingMotion>(
    make: () => T,
    register: (target: T) => () => void,
  ) {
    return () => {
      const first = make();
      const second = make();
      const releaseFirst = register(first);
      const releaseSecond = register(second);
      const { key } = shortcuts();
      releaseFirst();
      key("j");
      expect(first.next).not.toHaveBeenCalled();
      expect(second.next).toHaveBeenCalledWith(1);
      releaseSecond();
      key("j");
      expect(second.next).toHaveBeenCalledTimes(1);
    };
  }
  it(
    "releasing an old vault target does not clear a newer one",
    replacement(vault, registerVaultKeymap),
  );
  it(
    "releasing an old rail target does not clear a newer one",
    replacement(rail, registerRailKeymap),
  );

  it("showKeymapHelp is a no-op until registered, then only the live show fires", () => {
    showKeymapHelp();
    const first = vi.fn();
    const second = vi.fn();
    const releaseFirst = registerKeymapHelp(first);
    const releaseSecond = registerKeymapHelp(second);
    releaseFirst();
    showKeymapHelp();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
    releaseSecond();
    showKeymapHelp();
    expect(second).toHaveBeenCalledOnce();
  });

  it("focus helpers no-op without a listing and call focus when one is bound", () => {
    focusRailListing();
    focusVaultListing();
    const items = vault();
    const nav = rail();
    const stopVault = registerVaultKeymap(items);
    const stopRail = registerRailKeymap(nav);
    focusRailListing();
    focusVaultListing();
    expect(nav.focus).toHaveBeenCalledOnce();
    expect(items.focus).toHaveBeenCalledOnce();
    stopVault();
    stopRail();
    focusRailListing();
    focusVaultListing();
    expect(nav.focus).toHaveBeenCalledOnce();
    expect(items.focus).toHaveBeenCalledOnce();
  });

  it("focus helpers skip a listing that has no focus method", () => {
    const items = vault();
    const { focus: _vaultFocus, ...vaultRest } = items;
    const nav = rail();
    const { focus: _railFocus, ...railRest } = nav;
    const stopVault = registerVaultKeymap(vaultRest);
    const stopRail = registerRailKeymap(railRest);
    expect(() => {
      focusRailListing();
      focusVaultListing();
    }).not.toThrow();
    stopVault();
    stopRail();
  });
});

describe("ignore guards", () => {
  it("does not move while typing in input, textarea, select, or contenteditable", () => {
    const tree = vault();
    const release = registerVaultKeymap(tree);
    const handler = createKeymapHandler({
      navigate: vi.fn(),
      showHelp: vi.fn(),
    });
    const editable = document.createElement("div");
    Object.defineProperty(editable, "isContentEditable", { value: true });
    for (const el of [
      document.createElement("input"),
      document.createElement("textarea"),
      document.createElement("select"),
      editable,
    ]) {
      const event = new KeyboardEvent("keydown", {
        key: "j",
        cancelable: true,
      });
      Object.defineProperty(event, "target", { value: el });
      handler(event);
    }
    expect(tree.next).not.toHaveBeenCalled();
    release();
  });

  it("ignores meta and alt but still runs Control paging", () => {
    const tree = vault();
    const release = registerVaultKeymap(tree);
    const handler = createKeymapHandler({
      navigate: vi.fn(),
      showHelp: vi.fn(),
    });
    press(handler, "j", { metaKey: true });
    press(handler, "j", { altKey: true });
    press(handler, "d", { ctrlKey: true });
    expect(tree.next).not.toHaveBeenCalled();
    expect(tree.page).toHaveBeenCalledWith(1, "half");
    release();
  });

  it("Ctrl-l focuses the command bar even while typing", () => {
    document.body.innerHTML = '<input id="command-bar-input" />';
    const field = document.createElement("input");
    document.body.append(field);
    const handler = createKeymapHandler({
      navigate: vi.fn(),
      showHelp: vi.fn(),
    });
    const event = new KeyboardEvent("keydown", {
      key: "l",
      ctrlKey: true,
      cancelable: true,
    });
    Object.defineProperty(event, "target", { value: field });
    handler(event);
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe("command-bar-input");
  });

  it("a dialog without aria-modal does not trap the keymap", () => {
    const tree = vault();
    const release = registerVaultKeymap(tree);
    const handler = createKeymapHandler({
      navigate: vi.fn(),
      showHelp: vi.fn(),
    });
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    press(handler, "j");
    expect(tree.next).toHaveBeenCalledWith(1);
    release();
  });
});

describe("counts and the g leader", () => {
  it("caps at 999 and treats 990j as nine hundred ninety", () => {
    const tree = vault();
    const release = registerVaultKeymap(tree);
    const handler = createKeymapHandler({
      navigate: vi.fn(),
      showHelp: vi.fn(),
    });
    for (const digit of "9991") press(handler, digit);
    press(handler, "j");
    expect(tree.next).toHaveBeenCalledWith(999);
    press(handler, "9");
    press(handler, "9");
    press(handler, "0");
    press(handler, "k");
    expect(tree.previous).toHaveBeenCalledWith(990);
    release();
  });

  it("Control+1 is not a count", () => {
    const tree = vault();
    const release = registerVaultKeymap(tree);
    const handler = createKeymapHandler({
      navigate: vi.fn(),
      showHelp: vi.fn(),
    });
    press(handler, "1", { ctrlKey: true });
    press(handler, "j");
    expect(tree.next).toHaveBeenCalledWith(1);
    release();
  });

  it("g then 599ms then g is still gg; at 600ms the chord has died", () => {
    vi.useFakeTimers();
    const tree = vault();
    const release = registerVaultKeymap(tree);
    const handler = createKeymapHandler({
      navigate: vi.fn(),
      showHelp: vi.fn(),
    });
    press(handler, "g");
    vi.advanceTimersByTime(keymapSeams.goTimeoutMs - 1);
    press(handler, "g");
    expect(tree.first).toHaveBeenCalledOnce();
    press(handler, "g");
    vi.advanceTimersByTime(keymapSeams.goTimeoutMs);
    press(handler, "g");
    expect(tree.first).toHaveBeenCalledOnce();
    release();
  });

  it("g V jumps to vault because the section letter is case-insensitive", () => {
    const tree = vault();
    const release = registerVaultKeymap(tree);
    const navigate = vi.fn();
    const handler = createKeymapHandler({ navigate, showHelp: vi.fn() });
    press(handler, "g");
    press(handler, "V");
    expect(navigate).toHaveBeenCalledWith("/vault");
    release();
  });

  it("g jumps every section letter", () => {
    const tree = vault();
    const release = registerVaultKeymap(tree);
    const navigate = vi.fn();
    const handler = createKeymapHandler({ navigate, showHelp: vi.fn() });
    const jumps = [
      ["c", "/connections"],
      ["i", "/identity"],
      ["w", "/wallet"],
      ["y", "/activity"],
      ["s", "/settings"],
      ["v", "/vault"],
    ] as const;
    for (const [letter, path] of jumps) {
      press(handler, "g");
      press(handler, letter);
      expect(navigate).toHaveBeenCalledWith(path);
    }
    release();
  });

  it("5gg uses toIndex when present and first+next when not", () => {
    const withIndex = vault();
    const releaseIndexed = registerVaultKeymap(withIndex);
    const handler = createKeymapHandler({
      navigate: vi.fn(),
      showHelp: vi.fn(),
    });
    press(handler, "5");
    press(handler, "g");
    press(handler, "g");
    expect(withIndex.toIndex).toHaveBeenCalledWith(4);
    expect(withIndex.first).not.toHaveBeenCalled();
    releaseIndexed();

    const { toIndex: _omit, ...rest } = vault();
    const plain = rest;
    const releasePlain = registerVaultKeymap(plain);
    const handlerPlain = createKeymapHandler({
      navigate: vi.fn(),
      showHelp: vi.fn(),
    });
    press(handlerPlain, "5");
    press(handlerPlain, "g");
    press(handlerPlain, "g");
    expect(plain.first).toHaveBeenCalledOnce();
    expect(plain.next).toHaveBeenCalledWith(4);
    press(handlerPlain, "1");
    press(handlerPlain, "g");
    press(handlerPlain, "g");
    expect(plain.first).toHaveBeenCalledTimes(2);
    expect(plain.next).toHaveBeenCalledTimes(1);
    releasePlain();
  });
});

describe("bindings", () => {
  it("arrow aliases, Home/End, Backspace and Enter reach the listing", () => {
    const tree = vault();
    const release = registerVaultKeymap(tree);
    const handler = createKeymapHandler({
      navigate: vi.fn(),
      showHelp: vi.fn(),
    });
    press(handler, "ArrowDown");
    press(handler, "ArrowUp");
    press(handler, "ArrowRight");
    press(handler, "ArrowLeft");
    press(handler, "Backspace");
    press(handler, "Home");
    press(handler, "End");
    press(handler, "Enter");
    expect(tree.next).toHaveBeenCalledWith(1);
    expect(tree.previous).toHaveBeenCalledWith(1);
    expect(tree.enter).toHaveBeenCalledOnce();
    expect(tree.parent).toHaveBeenCalledTimes(2);
    expect(tree.first).toHaveBeenCalledOnce();
    expect(tree.last).toHaveBeenCalledOnce();
    expect(tree.activate).toHaveBeenCalledOnce();
    release();
  });

  it("a count repeats enter, parent and full-page", () => {
    const tree = vault();
    const release = registerVaultKeymap(tree);
    const handler = createKeymapHandler({
      navigate: vi.fn(),
      showHelp: vi.fn(),
    });
    press(handler, "3");
    press(handler, "l");
    press(handler, "2");
    press(handler, "h");
    press(handler, "2");
    press(handler, "PageDown");
    press(handler, "PageUp");
    expect(tree.enter).toHaveBeenCalledTimes(3);
    expect(tree.parent).toHaveBeenCalledTimes(2);
    expect(tree.page).toHaveBeenNthCalledWith(1, 1, "full");
    expect(tree.page).toHaveBeenNthCalledWith(2, 1, "full");
    expect(tree.page).toHaveBeenNthCalledWith(3, -1, "full");
    release();
  });

  it("Control p moves, Control n is left alone, n/p create/previous-verb", () => {
    const tree = vault();
    const release = registerVaultKeymap(tree);
    const handler = createKeymapHandler({
      navigate: vi.fn(),
      showHelp: vi.fn(),
    });
    expect(press(handler, "n", { ctrlKey: true }).defaultPrevented).toBe(false);
    press(handler, "p", { ctrlKey: true });
    press(handler, "n");
    press(handler, "u");
    press(handler, "e");
    press(handler, "x");
    press(handler, ".");
    press(handler, "/");
    press(handler, "y");
    press(handler, "$");
    press(handler, "?");
    expect(tree.next).not.toHaveBeenCalled();
    expect(tree.previous).toHaveBeenCalledWith(1);
    expect(tree.create).toHaveBeenCalledOnce();
    expect(tree.copyUsername).toHaveBeenCalledOnce();
    expect(tree.edit).toHaveBeenCalledOnce();
    expect(tree.trash).toHaveBeenCalledOnce();
    expect(tree.favorite).toHaveBeenCalledOnce();
    expect(tree.search).toHaveBeenCalledOnce();
    expect(tree.copySecret).toHaveBeenCalledOnce();
    expect(tree.last).toHaveBeenCalledOnce();
    release();
  });

  it("Control+u/f/b page and H/M/L hit the window edges", () => {
    const tree = vault();
    const release = registerVaultKeymap(tree);
    const handler = createKeymapHandler({
      navigate: vi.fn(),
      showHelp: vi.fn(),
    });
    press(handler, "u", { ctrlKey: true });
    press(handler, "f", { ctrlKey: true });
    press(handler, "b", { ctrlKey: true });
    press(handler, "H");
    press(handler, "M");
    press(handler, "L");
    expect(tree.page).toHaveBeenCalledWith(-1, "half");
    expect(tree.page).toHaveBeenCalledWith(1, "full");
    expect(tree.page).toHaveBeenCalledWith(-1, "full");
    expect(tree.edge).toHaveBeenCalledWith("high");
    expect(tree.edge).toHaveBeenCalledWith("mid");
    expect(tree.edge).toHaveBeenCalledWith("low");
    release();
  });

  it("Space preventDefault only when a listing holds the keyboard", () => {
    const tree = vault();
    const release = registerVaultKeymap(tree);
    const handler = createKeymapHandler({
      navigate: vi.fn(),
      showHelp: vi.fn(),
    });
    const loose = press(handler, " ");
    expect(loose.defaultPrevented).toBe(false);
    const wrap = document.createElement("nav");
    wrap.className = "railtree";
    const row = document.createElement("a");
    wrap.append(row);
    document.body.append(wrap);
    const held = new KeyboardEvent("keydown", {
      key: " ",
      bubbles: true,
      cancelable: true,
    });
    row.dispatchEvent(held);
    // The handler is not on the row — dispatch through the handler with target.
    const heldInTree = new KeyboardEvent("keydown", {
      key: " ",
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(heldInTree, "target", { value: row });
    handler(heldInTree);
    expect(heldInTree.defaultPrevented).toBe(true);
    const stray = new KeyboardEvent("keydown", {
      key: "z",
      cancelable: true,
    });
    Object.defineProperty(stray, "target", { value: row });
    handler(stray);
    expect(stray.defaultPrevented).toBe(false);
    release();
  });
});

describe("listing focus", () => {
  it("F6 on the vault listing focuses the rail, and the reverse", () => {
    const { tree, rail, handler } = withRail();
    const nav = railRow();
    const row = rowIn("vtree__rows");
    targeted(handler, "F6", nav);
    expect(tree.focus).toHaveBeenCalledOnce();
    expect(rail.focus).not.toHaveBeenCalled();
    targeted(handler, "F6", row);
    expect(rail.focus).toHaveBeenCalledOnce();
  });

  it.each([
    ["rail", "vault", railListing, railRow],
    ["vault", "rail", listing, () => rowIn("vtree__rows")],
  ] as const)(
    "Tab leaves the %s when no %s listing exists",
    (_, __, bind, row) => {
      const { tree, handler } = bind();
      const event = targeted(handler, "Tab", row());
      expect(tree.focus).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    },
  );

  it("j on a vault row drives the vault even when a rail is bound", () => {
    const { tree, rail, handler } = withRail();
    targeted(handler, "j", rowIn("vtree__rows"));
    expect(tree.next).toHaveBeenCalledWith(1);
    expect(rail.next).not.toHaveBeenCalled();
  });

  it.each([
    [
      "Escape closes search and focuses the listing that holds the keyboard",
      "rail",
    ],
    ["Escape on a vault row with both listings focuses the vault", "vault"],
  ] as const)("%s", (_, side) => {
    const { tree, rail, handler } = withRail();
    targeted(
      handler,
      "Escape",
      side === "rail" ? railRow() : rowIn("vtree__rows"),
    );
    expect(tree.closeSearch).toHaveBeenCalledOnce();
    if (side === "rail") expect(rail.focus).toHaveBeenCalledOnce();
    else {
      expect(tree.focus).toHaveBeenCalledOnce();
      expect(rail.focus).not.toHaveBeenCalled();
    }
  });
});
