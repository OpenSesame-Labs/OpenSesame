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

const sealJoinerVault = vi.hoisted(() => vi.fn());

vi.mock("./live-join-vault-seal.js", () => ({
  sealJoinerVault,
}));
vi.mock("../../screens/unlock/use-passkey-road.js", () => ({
  usePasskeyRoad: (hostOk: boolean) => hostOk,
}));

const link: LiveLink = {
  admission: "open",
  owner: "A".repeat(87),
  secret: "A".repeat(43),
  routes: null,
};
const originalHooks = { ...vaultHooksSeams };

beforeEach(() => {
  sealJoinerVault.mockReset();
  clearJoinDraft();
  joinDraft.sealBlocked = false;
  joinDraft.name = "  Alex  ";
});
afterEach(() => {
  cleanup();
  clearJoinDraft();
  joinDraft.sealBlocked = false;
  Object.assign(vaultHooksSeams, originalHooks);
});

describe("the live join ask", () => {
  it("needs a name on an unlocked device", () => {
    const { result } = renderHook(() => useAsk(link, "unlocked"));
    expect(result.current.ready).toBe(true);
    expect(result.current.cleanedName).toBe("Alex");
    act(() => result.current.set.setName("   "));
    expect(result.current.ready).toBe(false);
    act(() => result.current.set.setName("Grace"));
    expect(result.current.ready).toBe(true);
  });

  it("keeps join shut after a seal failure until a later seal succeeds", async () => {
    sealJoinerVault.mockRejectedValueOnce(
      new Error("Could not record the owner"),
    );
    const { result, rerender } = renderHook(
      ({ status }: { status: "empty" | "locked" | "unlocked" }) =>
        useAsk(link, status),
      { initialProps: { status: "empty" as const } },
    );
    await act(async () => {
      await result.current.sealOwnVault();
    });
    expect(sealJoinerVault).toHaveBeenCalledTimes(1);
    expect(result.current.failed).toBe("Could not record the owner");
    rerender({ status: "unlocked" });
    expect(result.current.sealProblem).toBeNull();
    expect(result.current.ready).toBe(false);
    act(() => result.current.set.setName("Grace"));
    act(() => result.current.set.setCode("bcdf-ghjk"));
    expect(result.current.failed).toBe("Could not record the owner");
    expect(result.current.ready).toBe(false);
    act(() => result.current.setFailed(""));
    expect(result.current.failed).toBe("");
    expect(result.current.ready).toBe(false);
    await act(async () => {
      await result.current.ask();
    });
    expect(result.current.ready).toBe(false);

    sealJoinerVault.mockResolvedValueOnce(undefined);
    rerender({ status: "empty" });
    await act(async () => {
      await result.current.sealOwnVault();
    });
    rerender({ status: "unlocked" });
    expect(result.current.failed).toBe("");
    expect(result.current.ready).toBe(true);
  });

  it("still clears an ask failure when the name changes", () => {
    joinDraft.failed = "This browser could not make a request code";
    const { result } = renderHook(() => useAsk(link, "unlocked"));
    expect(result.current.ready).toBe(false);
    act(() => result.current.set.setName("Grace"));
    expect(result.current.failed).toBe("");
    expect(result.current.ready).toBe(true);
  });

  it("needs a passkey-sealed vault when the local vault is locked", () => {
    const { result } = renderHook(() => useAsk(link, "locked"));
    expect(result.current.ready).toBe(false);
    expect(result.current.sealProblem).toBe(
      "Create your vault with a passkey before joining.",
    );
  });

  it("needs a passkey-sealed vault on an empty device, never a password", () => {
    const { result } = renderHook(() => useAsk(link, "empty"));
    expect(result.current.ready).toBe(false);
    expect(result.current.sealProblem).toBe(
      "Create your vault with a passkey before joining.",
    );
    expect(result.current.fields).not.toHaveProperty("password");
  });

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

  it("draws passkey vault setup on a new device with a visible reason", () => {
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
    expect(
      form.getByRole("button", { name: "Create vault with passkey" }),
    ).toBeTruthy();
    expect(
      form.getByText("Create your vault with a passkey before joining."),
    ).toBeTruthy();
    expect(form.queryByLabelText("Your vault password")).toBeNull();
    expect(
      form.getByText(/save a recovery key in Settings, under Security/),
    ).toBeTruthy();
  });

});