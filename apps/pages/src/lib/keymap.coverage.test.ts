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
    const { tree, handler } = listing();
    const editable = document.createElement("div");
    Object.defineProperty(editable, "isContentEditable", { value: true });
    for (const el of [
      document.createElement("input"),
      document.createElement("textarea"),
      document.createElement("select"),
      editable,
    ]) {
      targeted(handler, "j", el);
    }
    expect(tree.next).not.toHaveBeenCalled();
  });

  it("ignores meta and alt but still runs Control paging", () => {
    const { tree, key } = listing();
    key("j", { metaKey: true });
    key("j", { altKey: true });
    key("d", { ctrlKey: true });
    expect(tree.next).not.toHaveBeenCalled();
    expect(tree.page).toHaveBeenCalledWith(1, "half");
  });

  it("Ctrl-l focuses the command bar even while typing", () => {
    document.body.innerHTML = '<input id="command-bar-input" />';
    const field = document.createElement("input");
    document.body.append(field);
    const event = targeted(shortcuts().handler, "l", field, { ctrlKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe("command-bar-input");
  });

  it("a dialog without aria-modal does not trap the keymap", () => {
    const { tree, key } = listing();
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    key("j");
    expect(tree.next).toHaveBeenCalledWith(1);
  });
});

describe("counts and the g leader", () => {
  it("caps at 999 and treats 990j as nine hundred ninety", () => {
    const { tree, type } = listing();
    type("9991j");
    expect(tree.next).toHaveBeenCalledWith(999);
    type("990k");
    expect(tree.previous).toHaveBeenCalledWith(990);
  });

  it("Control+1 is not a count", () => {
    const { tree, key } = listing();
    key("1", { ctrlKey: true });
    key("j");
    expect(tree.next).toHaveBeenCalledWith(1);
  });

  it("g then 599ms then g is still gg; at 600ms the chord has died", () => {
    vi.useFakeTimers();
    const { tree, key } = listing();
    key("g");
    vi.advanceTimersByTime(keymapSeams.goTimeoutMs - 1);
    key("g");
    expect(tree.first).toHaveBeenCalledOnce();
    key("g");
    vi.advanceTimersByTime(keymapSeams.goTimeoutMs);
    key("g");
    expect(tree.first).toHaveBeenCalledOnce();
  });

  it("g V jumps to vault because the section letter is case-insensitive", () => {
    const { type, navigate } = listing();
    type("gV");
    expect(navigate).toHaveBeenCalledWith("/vault");
  });

  it("g jumps every section letter", () => {
    const { type, navigate } = listing();
    const jumps = [
      ["c", "/connections"],
      ["i", "/identity"],
      ["w", "/wallet"],
      ["y", "/activity"],
      ["s", "/settings"],
      ["v", "/vault"],
    ] as const;
    for (const [letter, path] of jumps) {
      type(`g${letter}`);
      expect(navigate).toHaveBeenCalledWith(path);
    }
  });

  it("5gg uses toIndex when present and first+next when not", () => {
    const withIndex = vault();
    const releaseIndexed = registerVaultKeymap(withIndex);
    shortcuts().type("5gg");
    expect(withIndex.toIndex).toHaveBeenCalledWith(4);
    expect(withIndex.first).not.toHaveBeenCalled();
    releaseIndexed();

    const { toIndex: _omit, ...plain } = vault();
    const { type } = listing(plain);
    type("5gg");
    expect(plain.first).toHaveBeenCalledOnce();
    expect(plain.next).toHaveBeenCalledWith(4);
    type("1gg");
    expect(plain.first).toHaveBeenCalledTimes(2);
    expect(plain.next).toHaveBeenCalledTimes(1);
  });
});

describe("bindings", () => {
  it("arrow aliases, Home/End, Backspace and Enter reach the listing", () => {
    const { tree, key } = listing();
    key("ArrowDown");
    key("ArrowUp");
    key("ArrowRight");
    key("ArrowLeft");
    key("Backspace");
    key("Home");
    key("End");
    key("Enter");
    expect(tree.next).toHaveBeenCalledWith(1);
    expect(tree.previous).toHaveBeenCalledWith(1);
    expect(tree.enter).toHaveBeenCalledOnce();
    expect(tree.parent).toHaveBeenCalledTimes(2);
    expect(tree.first).toHaveBeenCalledOnce();
    expect(tree.last).toHaveBeenCalledOnce();
    expect(tree.activate).toHaveBeenCalledOnce();
  });

  it("a count repeats enter, parent and full-page", () => {
    const { tree, key, type } = listing();
    type("3l2h2");
    key("PageDown");
    key("PageUp");
    expect(tree.enter).toHaveBeenCalledTimes(3);
    expect(tree.parent).toHaveBeenCalledTimes(2);
    expect(tree.page).toHaveBeenNthCalledWith(1, 1, "full");
    expect(tree.page).toHaveBeenNthCalledWith(2, 1, "full");
    expect(tree.page).toHaveBeenNthCalledWith(3, -1, "full");
  });

  it("Control p moves, Control n is left alone, n/p create/previous-verb", () => {
    const { tree, key, type } = listing();
    expect(key("n", { ctrlKey: true }).defaultPrevented).toBe(false);
    key("p", { ctrlKey: true });
    type("nuex./y$?");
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
  });

  it("Control+u/f/b page and H/M/L hit the window edges", () => {
    const { tree, key, type } = listing();
    key("u", { ctrlKey: true });
    key("f", { ctrlKey: true });
    key("b", { ctrlKey: true });
    type("HML");
    expect(tree.page).toHaveBeenCalledWith(-1, "half");
    expect(tree.page).toHaveBeenCalledWith(1, "full");
    expect(tree.page).toHaveBeenCalledWith(-1, "full");
    expect(tree.edge).toHaveBeenCalledWith("high");
    expect(tree.edge).toHaveBeenCalledWith("mid");
    expect(tree.edge).toHaveBeenCalledWith("low");
  });

  it("Space preventDefault only when a listing holds the keyboard", () => {
    const { key, handler } = listing();
    const loose = key(" ");
    expect(loose.defaultPrevented).toBe(false);
    const row = railRow();
    const held = new KeyboardEvent("keydown", {
      key: " ",
      bubbles: true,
      cancelable: true,
    });
    row.dispatchEvent(held);
    // The handler is not on the row — dispatch through the handler with target.
    const heldInTree = targeted(handler, " ", row, { bubbles: true });
    expect(heldInTree.defaultPrevented).toBe(true);
    const stray = targeted(handler, "z", row);
    expect(stray.defaultPrevented).toBe(false);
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
