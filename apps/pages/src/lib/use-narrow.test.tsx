/** @vitest-environment jsdom */
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useMediaQuery, useNarrow } from "./use-narrow.js";
import { stubMatchMedia } from "./use-narrow.test-support.js";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("media hooks", () => {
  it("answers what the browser says", () => {
    stubMatchMedia((query) => query.includes("max-width: 900px"));
    expect(renderHook(() => useNarrow()).result.current).toBe(true);
    stubMatchMedia((query) => query.includes("any-pointer: fine"));
    expect(renderHook(() => useNarrow()).result.current).toBe(false);
    expect(
      renderHook(() => useMediaQuery("(any-pointer: fine)", false)).result
        .current,
    ).toBe(true);
  });

  it("answers the caller's default where nothing can be measured", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(renderHook(() => useNarrow()).result.current).toBe(false);
    expect(renderHook(() => useMediaQuery("(x)", true)).result.current).toBe(
      true,
    );
  });
});
