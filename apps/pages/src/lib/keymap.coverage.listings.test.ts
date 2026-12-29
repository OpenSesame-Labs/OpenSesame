/** @vitest-environment jsdom */
/**
 * The second half of the keymap coverage suite: what the handler does with
 * no listing registered or a partial one, and which events it consumes.
 * Split from `keymap.coverage.test.ts` for the module-size budget (ADR 0093);
 * both halves drive the same harness.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { focusVaultListing, keymapSeams } from "./keymap.js";
import {
  listing,
  rail,
  railListing,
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

describe("unbound and partial listings", () => {
  it("does not throw on motions, verbs, counts or g when nothing is registered", () => {
    const { showHelp, navigate, key, type } = shortcuts();
    expect(() => {
      type("jklhG$");
      for (const name of ["Home", "End"]) key(name);
      type("HML");
      for (const name of ["PageDown", "PageUp", "Enter", "/", "Escape"])
        key(name);
      type("yuexn.s?");
      for (const name of [
        "ArrowDown",
        "ArrowUp",
        "ArrowRight",
        "ArrowLeft",
        "Backspace",
      ])
        key(name);
      for (const name of "dufbnp") key(name, { ctrlKey: true });
      type("5Ggg0ga");
      key("$", { shiftKey: false });
    }).not.toThrow();
    expect(showHelp).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith("/access");
  });

  it("does not throw paging, edges, focus or 5gg on a listing that omits them", () => {
    const {
      page: _page,
      edge: _edge,
      focus: _focus,
      toIndex: _toIndex,
      ...rest
    } = vault();
    const { key, type } = listing(rest);
    expect(() => {
      type("HML");
      key("PageDown");
      key("PageUp");
      for (const name of "dufb") key(name, { ctrlKey: true });
      key("Escape");
      type("5gg5G");
      focusVaultListing();
    }).not.toThrow();
    expect(rest.first).toHaveBeenCalledTimes(2);
    expect(rest.next).toHaveBeenCalledWith(4);
  });

  it("j on a non-listing node still drives the rail when only the rail is bound", () => {
    const { tree: nav, handler } = railListing();
    targeted(handler, "j", document.body);
    expect(nav.next).toHaveBeenCalledWith(1);
  });

  it("j outside both listings drives the vault when both are bound", () => {
    const { tree: items, rail: nav, handler } = withRail();
    targeted(handler, "j", document.body);
    expect(items.next).toHaveBeenCalledWith(1);
    expect(nav.next).not.toHaveBeenCalled();
  });

  it("Tab on a rail row with nothing registered is a no-op", () => {
    const { handler } = shortcuts();
    expect(() => targeted(handler, "Tab", rowIn("railtree"))).not.toThrow();
  });

  it("Tab on a rail that has no focus method does not throw", () => {
    const { focus: _focus, ...rest } = rail();
    const { handler } = railListing(rest);
    expect(() => targeted(handler, "Tab", rowIn("railtree"))).not.toThrow();
  });

  it("j on a vault row is a no-op when only the rail is bound", () => {
    const { tree: nav, handler } = railListing();
    targeted(handler, "j", rowIn("vtree__rows"));
    expect(nav.next).not.toHaveBeenCalled();
  });
});

describe("preventDefault and chord timers", () => {
  it("prevents default on counts, g, motions and verbs", () => {
    const { showHelp, navigate, key } = listing();
    for (const name of [..."5jy?ggga010k", "Escape"]) {
      expect(key(name).defaultPrevented).toBe(true);
    }
    expect(showHelp).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith("/access");
  });

  it("Shift+? and unshifted ? both open help, and unshifted $ still jumps last", () => {
    const { tree, showHelp, key } = listing();
    key("?", { shiftKey: true });
    key("?", { shiftKey: false });
    key("$", { shiftKey: false });
    expect(showHelp).toHaveBeenCalledTimes(2);
    expect(tree.last).toHaveBeenCalledOnce();
  });

  it("0 as first cancels a pending g so the next letter is not a section jump", () => {
    const { tree, navigate, type } = listing();
    type("g0v");
    expect(tree.first).toHaveBeenCalledOnce();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("a failed g chord is over before the next g, so gg is two keys later", () => {
    const { tree, type, key } = listing();
    type("gkg");
    expect(tree.first).not.toHaveBeenCalled();
    expect(tree.previous).toHaveBeenCalledWith(1);
    key("g");
    expect(tree.first).toHaveBeenCalledOnce();
  });

  it("a failed g chord cancels its timer so a later gg still jumps", () => {
    vi.useFakeTimers();
    const { tree, type, key } = listing();
    type("gk");
    vi.advanceTimersByTime(100);
    key("g");
    vi.advanceTimersByTime(keymapSeams.goTimeoutMs - 100);
    key("g");
    expect(tree.first).toHaveBeenCalledOnce();
    expect(tree.previous).toHaveBeenCalledWith(1);
  });

  it("a repeating j still moves, but composing IME keydowns do not", () => {
    const { tree, key } = listing();
    key("j", { repeat: true });
    expect(tree.next).toHaveBeenCalledWith(1);
    key("j", { isComposing: true });
    expect(tree.next).toHaveBeenCalledTimes(1);
  });
});
