/** @vitest-environment jsdom */
import type { LiveLink } from "@opensesame/app-core/lib/live/link.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  act,
  cleanup,
  render,
  renderHook,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { clearJoinDraft, joinDraft } from "./live-hooks.js";
import { useAsk } from "./live-join-ask-state.js";
import { LiveJoinAskForm } from "./live-join-route-parts.js";

const link: LiveLink = {
  admission: "open",
  owner: "A".repeat(87),
  secret: "A".repeat(43),
  routes: null,
};
const originalHooks = { ...vaultHooksSeams };

beforeEach(() => {
  clearJoinDraft();
  joinDraft.name = "  Alex  ";
});
afterEach(() => {
  cleanup();
  clearJoinDraft();
  Object.assign(vaultHooksSeams, originalHooks);
});

describe("the live join ask", () => {
  it("aborts the pending passkey when the join draft closes", async () => {
    const create = vi.spyOn(vaultStore, "createWithPasskey").mockImplementation(
      (signal) =>
        new Promise((_, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        }),
    );
    try {
      const { result } = renderHook(() => useAsk(link, "empty"));
      await act(async () => {
        const pending = result.current.ask();
        const signal = create.mock.calls[0]?.[0];
        expect(signal?.aborted).toBe(false);
        clearJoinDraft();
        expect(signal?.aborted).toBe(true);
        await pending;
      });
      expect(joinDraft.failed).toBe("");
    } finally {
      create.mockRestore();
    }
  });

  it("needs a name on an unlocked device", () => {
    const { result } = renderHook(() => useAsk(link, "unlocked"));
    expect(result.current.ready).toBe(true);
    expect(result.current.cleanedName).toBe("Alex");
    act(() => result.current.set.setName("   "));
    expect(result.current.ready).toBe(false);
    act(() => result.current.set.setName("Grace"));
    expect(result.current.ready).toBe(true);
  });

  it.each(["locked", "empty"] as const)(
    "needs no typed secret for a %s vault",
    (status) => {
      const { result } = renderHook(() => useAsk(link, status));
      expect(result.current.ready).toBe(true);
      expect(result.current.fields).not.toHaveProperty("password");
    },
  );

  it("asks only for an invite code on an invite link", () => {
    const { result, rerender } = renderHook(
      ({ held }: { held: LiveLink }) => useAsk(held, "unlocked"),
      { initialProps: { held: { ...link, admission: "invite" } } },
    );
    expect(result.current.needsCode).toBe(true);
    expect(result.current.ready).toBe(false);
    act(() => result.current.set.setCode("bcdf-ghjk"));
    expect(result.current.normalized).toBe("BCDF-GHJK");
    expect(result.current.ready).toBe(true);
    rerender({ held: { ...link, routes: "!" } });
    expect(result.current.link).toBeNull();
    expect(result.current.ready).toBe(false);
  });

  it("draws the vault setup on a new device with a visible reason", () => {
    Object.assign(vaultHooksSeams, {
      useVault: () => ({
        ...vaultStore.getSnapshot(),
        status: "empty" as const,
      }),
    });
    const form = within(render(<LiveJoinAskForm held={link} />).container);
    expect(form.getAllByRole("textbox").map((field) => field.id)).toEqual([
      "live-name",
      "live-note",
    ]);
    expect(form.queryByLabelText("Your vault password")).toBeNull();
    expect(form.getByText(/Create a passkey/)).toBeTruthy();
  });
});
