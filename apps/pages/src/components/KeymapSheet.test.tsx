/** @vitest-environment jsdom */
import {
  resetKeymap,
  saveKeymapData,
} from "@opensesame/app-core/lib/keymap/store.js";
import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COARSE_POINTER_QUERY, isTouchPointer } from "../lib/gestures.js";
import { useMediaQuery, useNarrow } from "../lib/use-narrow.js";
import {
  FakeMediaQueryList,
  stubMatchMedia,
  stubPointer,
} from "../lib/use-narrow.test-support.js";
import { KeymapSheet } from "./KeymapSheet.js";
import { useCoarsePointer } from "./use-coarse-pointer.js";

afterEach(() => {
  cleanup();
  resetKeymap();
  vi.unstubAllGlobals();
});

function openSheet() {
  render(<KeymapSheet open close={vi.fn()} />);
}

describe("KeymapSheet", () => {
  const cells = (action: string) =>
    screen.queryAllByRole("cell").filter((cell) => cell.textContent === action);
  function row(action: string) {
    const found = cells(action)[0]?.closest("tr");
    if (!found) throw new Error(`no row for ${action}`);
    return within(found);
  }

  describe("the keyboard sheet", () => {
    it("draws the defaults as authored on an untouched keymap", () => {
      openSheet();
      expect(row("Move").getByText("j / k or arrows")).toBeTruthy();
    });

    it("moves j from Move to Edit instead of appending a second row", () => {
      saveKeymapData({ bindings: { j: "item.edit" }, macros: {} });
      openSheet();
      expect(cells("Move")).toHaveLength(0);
      expect(screen.queryByText("j / k or arrows")).toBeNull();
      const edit = cells("Edit");
      expect(edit).toHaveLength(1);
      expect(edit[0]?.closest("tr")?.textContent).toContain("j / e");
    });

    it("follows a rebinding made while the sheet is open", () => {
      openSheet();
      expect(cells("Move")[0]?.closest("tr")).toBeTruthy();
      act(() => {
        saveKeymapData({ bindings: { j: "nop", k: "nop" }, macros: {} });
      });
      expect(screen.queryByText("j / k or arrows")).toBeNull();
      expect(row("Next row").getByText("↓")).toBeTruthy();
    });
  });
});

describe("touch", () => {
  describe("the help sheet", () => {
    it.each([
      ["gestures, not keys, under a finger", true, "Gestures"],
      ["keys with a mouse", false, "Keyboard shortcuts"],
    ] as const)("lists %s", (_, coarse, name) => {
      stubPointer(coarse);
      openSheet();
      expect(screen.getByRole("dialog", { name })).toBeTruthy();
      const swipe = screen.queryByText("Swipe a row left");
      if (coarse) {
        expect(swipe).toBeTruthy();
        expect(screen.queryByText("Ctrl-d / u")).toBeNull();
      } else expect(swipe).toBeNull();
    });
  });
});

describe("useCoarsePointer", () => {
  it("reads the one query isTouchPointer reads", () => {
    const asked = new Set<string>();
    stubMatchMedia((query) => {
      asked.add(query);
      return true;
    });
    expect(renderHook(useCoarsePointer).result.current).toBe(true);
    expect(isTouchPointer()).toBe(true);
    expect(asked).toEqual(new Set([COARSE_POINTER_QUERY]));
  });

  it.each([
    ["follows a pointer that changes while the page is open", false],
    ["does not throw on a MediaQueryList that has only addListener", true],
  ] as const)("%s", (_, legacy) => {
    const media = new FakeMediaQueryList(COARSE_POINTER_QUERY, false);
    const safari = {
      get matches() {
        return media.matches;
      },
      addListener: media.addListener.bind(media),
      removeListener: media.removeListener.bind(media),
    };
    vi.stubGlobal("matchMedia", () => (legacy ? safari : media));
    const { result } = renderHook(useCoarsePointer);
    expect(result.current).toBe(false);
    act(() => media.set(true));
    expect(result.current).toBe(true);
  });

  it("does not throw on a bare object or no list at all", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    expect(renderHook(useCoarsePointer).result.current).toBe(true);
    cleanup();
    vi.stubGlobal("matchMedia", () => null);
    expect(renderHook(useCoarsePointer).result.current).toBe(false);
  });
});

describe("media hooks", () => {
  const narrow = () => renderHook(useNarrow).result.current;
  const matches = (query: string, fallback: boolean) =>
    renderHook(() => useMediaQuery(query, fallback)).result.current;
  it("answers what the browser says", () => {
    stubMatchMedia((query) => query.includes("max-width: 900px"));
    expect(narrow()).toBe(true);
    stubMatchMedia((query) => query.includes("any-pointer: fine"));
    expect(narrow()).toBe(false);
    expect(matches("(any-pointer: fine)", false)).toBe(true);
  });

  it("answers the caller's default where nothing can be measured", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(narrow()).toBe(false);
    expect(matches("(x)", true)).toBe(true);
  });
});
