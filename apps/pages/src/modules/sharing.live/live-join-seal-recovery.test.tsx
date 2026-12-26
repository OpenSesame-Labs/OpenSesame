/** @vitest-environment jsdom */
/**
 * The joiner's own vault, once its owner is stored: what a later failure may
 * and may not do. The caller discards `sealOwnVault`'s promise, so nothing is
 * rethrown; the form shows the failure, an owner lifts the latch through the
 * directory read, and the recovery key is offered again on the next seal.
 */
import type { LiveLink } from "@opensesame/app-core/lib/live/link.js";
import * as localDirectory from "@opensesame/app-core/lib/local-directory.js";
import type { LocalDirectory } from "@opensesame/app-core/lib/local-directory-types.js";

const sealJoinerVault = vi.hoisted(() => vi.fn());
const offerRecoveryKey = vi.hoisted(() => vi.fn());

vi.mock("./live-join-vault-seal.js", () => ({
  sealJoinerVault,
}));
vi.mock("@opensesame/app-core/lib/vault/pending-import.js", async (load) => ({
  ...(await load<
    typeof import("@opensesame/app-core/lib/vault/pending-import.js")
  >()),
  offerRecoveryKey,
}));
vi.mock("../../screens/unlock/use-passkey-road.js", () => ({
  usePasskeyRoad: (hostOk: boolean) => hostOk,
}));

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearJoinDraft, joinDraft } from "./live-hooks.js";
import { useAsk } from "./live-join-ask-state.js";

type SealStatus = "empty" | "unlocked";

const ownerDirectory: LocalDirectory = {
  version: 2,
  revision: 1,
  entries: [{ id: "person-1", kind: "person", name: "Alex", enabled: true }],
  memberships: [
    { organizationId: "org-1", principalId: "person-1", role: "owner" },
  ],
};
const emptyDirectory: LocalDirectory = {
  version: 2,
  revision: 1,
  entries: [],
  memberships: [],
};

const link: LiveLink = {
  admission: "open",
  owner: "A".repeat(87),
  secret: "A".repeat(43),
  routes: null,
};

async function settleOwner(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

const readLocalDirectory = vi.spyOn(localDirectory, "readLocalDirectory");

beforeEach(() => {
  sealJoinerVault.mockReset();
  offerRecoveryKey.mockReset();
  readLocalDirectory.mockReset();
  readLocalDirectory.mockResolvedValue(ownerDirectory);
  clearJoinDraft();
  joinDraft.sealBlocked = false;
  joinDraft.name = "  Alex  ";
});
afterEach(() => {
  cleanup();
  clearJoinDraft();
  joinDraft.sealBlocked = false;
});

describe("the joiner's vault after its owner is stored", () => {
  it("shows an owner recovery throw after the offer without rejecting", async () => {
    // The owner is stored and only the recovery offer failed. The caller
    // discards the promise, so a rethrow would be an unhandled rejection.
    sealJoinerVault.mockImplementationOnce(
      async ({ onCommitted }: { onCommitted?: () => void }) => {
        onCommitted?.();
        throw new Error("offer failed");
      },
    );
    const { result, rerender } = renderHook<
      ReturnType<typeof useAsk>,
      { status: SealStatus }
    >(({ status }) => useAsk(link, status), {
      initialProps: { status: "empty" },
    });
    await act(async () => {
      await result.current.sealOwnVault();
    });
    expect(joinDraft.failed).toBe("offer failed");
    expect(joinDraft.sealBlocked).toBe(true);
    expect(result.current.ready).toBe(false);
    // An owner lifts the latch: the seal is done, and only the offer failed.
    rerender({ status: "unlocked" });
    await settleOwner();
    expect(joinDraft.sealBlocked).toBe(false);
    expect(result.current.failed).toBe("offer failed");
    expect(result.current.ready).toBe(false);
  });

  it("offers the recovery key again when the vault already has an owner", async () => {
    const { result } = renderHook(() => useAsk(link, "unlocked"));
    await settleOwner();
    await act(async () => {
      await result.current.sealOwnVault();
    });
    expect(sealJoinerVault).not.toHaveBeenCalled();
    expect(offerRecoveryKey).toHaveBeenCalledTimes(1);
  });

  it("keeps a failed seal latched when a restored prior tomb happens to have an owner", async () => {
    // A rollback restored the prior vault. Its owner says nothing about the
    // seal that failed, which stored none.
    sealJoinerVault.mockRejectedValueOnce(new Error("passkey failed"));
    const { result } = renderHook(() => useAsk(link, "empty"));
    await act(async () => {
      await result.current.sealOwnVault();
    });
    expect(joinDraft.failed).toBe("passkey failed");
    expect(joinDraft.sealBlocked).toBe(true);
    expect(offerRecoveryKey).not.toHaveBeenCalled();
    expect(result.current.ready).toBe(false);
  });

  it("keeps a committed abort latched, with nothing offered", async () => {
    readLocalDirectory.mockResolvedValue(emptyDirectory);
    sealJoinerVault.mockImplementationOnce(
      async ({
        onCommitted,
        signal,
      }: {
        onCommitted?: () => void;
        signal?: AbortSignal;
      }) =>
        new Promise<void>((_resolve, reject) => {
          onCommitted?.();
          signal?.addEventListener("abort", () => {
            reject(
              new DOMException("The operation was aborted.", "AbortError"),
            );
          });
        }),
    );
    const { result, unmount } = renderHook(() => useAsk(link, "empty"));
    let pending = Promise.resolve();
    act(() => {
      pending = result.current.sealOwnVault();
    });
    unmount();
    await act(async () => {
      await pending;
    });
    expect(joinDraft.sealBlocked).toBe(true);
    expect(joinDraft.failed).toBe("The operation was aborted.");
    expect(offerRecoveryKey).not.toHaveBeenCalled();
  });
});
