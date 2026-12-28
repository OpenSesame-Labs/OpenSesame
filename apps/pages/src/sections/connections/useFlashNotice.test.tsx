/** @vitest-environment jsdom */
import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import type { Flash } from "@opensesame/app-core/sections/connections/shared.js";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useOwnFlash } from "./connect/useNativeActionWithdrawal.js";
import { useScopedState } from "./use-scoped-state.js";
import { useFlashNotice } from "./useFlashNotice.js";

afterEach(() => {
  cleanup();
  clearNotices();
});

function mount(initial: Flash | null) {
  return renderHook(
    ({ flash }: { flash: Flash | null }) =>
      useFlashNotice(flash, "workos", "WorkOS"),
    { initialProps: { flash: initial } },
  );
}

describe("a connector page's failure mark, mirrored into the bell", () => {
  it("says the sentence as a notice, in the mark's own tone", () => {
    const hook = mount({ tone: "err", text: "Connect refused the key." });
    expect(listNotices()).toMatchObject([
      {
        id: "connector:workos",
        tone: "err",
        title: "WorkOS",
        body: "Connect refused the key.",
      },
    ]);
    hook.rerender({
      flash: { tone: "warn", text: "Consent was not finished." },
    });
    expect(listNotices()).toMatchObject([
      {
        id: "connector:workos",
        tone: "warn",
        body: "Consent was not finished.",
      },
    ]);
  });

  it("draws nothing for a success, and clears a failure the success follows", () => {
    const hook = mount({ tone: "err", text: "Connect refused the key." });
    hook.rerender({ flash: { tone: "ok", text: "WorkOS is ready." } });
    expect(listNotices()).toEqual([]);
  });

  it("does not outlive the page it is a condition of", () => {
    const hook = mount({ tone: "err", text: "Connect refused the key." });
    hook.unmount();
    expect(listNotices()).toEqual([]);
  });
});

/** Two actions on one page, over the page's real notice. */
function page() {
  return renderHook(() => {
    const [flash, setFlash] = useScopedState<Flash>("stripe-vault");
    return {
      flash,
      list: useOwnFlash(setFlash, "one", "list"),
      verify: useOwnFlash(setFlash, "one", "verify"),
      other: useOwnFlash(setFlash, "two", "list"),
    };
  });
}
const failed = (text: string): Flash => ({ tone: "err", text });

it("takes down the notice the retried action raised", () => {
  const { result } = page();
  act(() => result.current.list.raise(failed("list")));
  expect(result.current.flash?.text).toBe("list");
  act(() => result.current.list.withdraw());
  expect(result.current.flash).toBeNull();
});

it("leaves a newer notice from another action, even one worded the same", () => {
  const { result } = page();
  act(() => result.current.list.raise(failed("offline")));
  act(() => result.current.verify.raise(failed("offline")));
  act(() => result.current.list.withdraw());
  expect(result.current.flash?.text).toBe("offline");
  act(() => result.current.verify.withdraw());
  expect(result.current.flash).toBeNull();
});

it("leaves the page's notice alone when the action never failed", () => {
  const { result } = page();
  act(() => result.current.verify.raise(failed("verify")));
  act(() => result.current.list.withdraw());
  expect(result.current.flash?.text).toBe("verify");
});

it("leaves the notice of another connection to the same provider", () => {
  const { result } = page();
  act(() => result.current.list.raise(failed("list")));
  act(() => result.current.other.withdraw());
  expect(result.current.flash?.text).toBe("list");
});

function mountScopedValue() {
  return renderHook(({ scope }) => useScopedState<string>(scope), {
    initialProps: { scope: "github" },
  });
}
describe("useScopedState", () => {
  it("shows a value only on the scope that set it", () => {
    const { result, rerender } = mountScopedValue();
    act(() => result.current[1]("from github"));
    expect(result.current[0]).toBe("from github");

    rerender({ scope: "better-auth" });
    expect(result.current[0]).toBeNull();
  });

  it("does not bring the value back when the first scope is opened again", () => {
    const { result, rerender } = mountScopedValue();
    act(() => result.current[1]("from github"));
    rerender({ scope: "better-auth" });
    rerender({ scope: "github" });
    expect(result.current[0]).toBeNull();
  });

  it("is cleared by setting null", () => {
    const { result } = renderHook(() => useScopedState<string>("github"));
    act(() => result.current[1]("x"));
    act(() => result.current[1](null));
    expect(result.current[0]).toBeNull();
  });
});
