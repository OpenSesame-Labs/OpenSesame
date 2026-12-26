/** @vitest-environment jsdom */
import type { LiveLink } from "@opensesame/app-core/lib/live/link.js";
import * as liveSession from "@opensesame/app-core/lib/live/session.js";
import type { LocalDirectory } from "@opensesame/app-core/lib/local-directory.js";
import * as localDirectory from "@opensesame/app-core/lib/local-directory.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { sessionStore } from "@opensesame/app-core/ports.js";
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
import {
  type VaultStatus,
  liveJoinRecoveryDebtKey,
  MISSING_OWNER as missingOwner,
  useAsk,
} from "./live-join-ask-state.js";
import { LiveJoinAskForm } from "./live-join-route-parts.js";
import { LiveJoinRecoveryOfferError } from "./live-join-vault-seal.js";

const sealJoinerVault = vi.hoisted(() => vi.fn());

vi.mock("./live-join-vault-seal.js", async () => {
  const actual = await vi.importActual<
    typeof import("./live-join-vault-seal.js")
  >("./live-join-vault-seal.js");
  return { ...actual, sealJoinerVault };
});
vi.mock("../../screens/unlock/use-passkey-road.js", () => ({
  usePasskeyRoad: (hostOk: boolean) => hostOk,
}));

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
  revision: 0,
  entries: [],
  memberships: [],
};

async function settleOwner(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

const link: LiveLink = {
  admission: "open",
  owner: "A".repeat(87),
  secret: "A".repeat(43),
  routes: null,
};
const originalHooks = { ...vaultHooksSeams };

const readLocalDirectory = vi.spyOn(localDirectory, "readLocalDirectory");
const joinLive = vi.spyOn(liveSession, "joinLive");

function forgetStoredRecoveryDebt(): void {
  sessionStore().removeItem(liveJoinRecoveryDebtKey(vaultStore.activeTomb()));
}

function renderUnlockedJoin() {
  Object.assign(vaultHooksSeams, {
    useVault: () => ({
      ...vaultStore.getSnapshot(),
      status: "unlocked" as const,
    }),
  });
  return render(<LiveJoinAskForm held={link} />);
}

beforeEach(() => {
  sealJoinerVault.mockReset();
  joinLive.mockReset();
  joinLive.mockResolvedValue(undefined as never);
  readLocalDirectory.mockReset();
  readLocalDirectory.mockResolvedValue(ownerDirectory as never);
  forgetStoredRecoveryDebt();
  clearJoinDraft();
  joinDraft.sealBlocked = false;
  joinDraft.failed = "";
  joinDraft.recoveryTomb = "";
  joinDraft.name = "  Alex  ";
});
afterEach(() => {
  cleanup();
  forgetStoredRecoveryDebt();
  joinDraft.sealBlocked = false;
  joinDraft.failed = "";
  joinDraft.recoveryTomb = "";
  clearJoinDraft();
  Object.assign(vaultHooksSeams, originalHooks);
});

describe("the live join ask", () => {
  it("needs a name on an unlocked device", async () => {
    const { result } = renderHook(() => useAsk(link, "unlocked"));
    expect(result.current.ready).toBe(false);
    await settleOwner();
    expect(result.current.ready).toBe(true);
    expect(result.current.cleanedName).toBe("Alex");
    act(() => result.current.set.setName("   "));
    expect(result.current.ready).toBe(false);
    act(() => result.current.set.setName("Grace"));
    expect(result.current.ready).toBe(true);
  });

  it("keeps join shut after a seal failure until a later seal succeeds", async () => {
    readLocalDirectory.mockResolvedValue(emptyDirectory);
    sealJoinerVault.mockRejectedValueOnce(
      new Error("Could not record the owner"),
    );
    const { result, rerender } = renderHook(
      ({ status }: { status: VaultStatus }) => useAsk(link, status),
      { initialProps: { status: "empty" as VaultStatus } },
    );
    await act(async () => {
      await result.current.sealOwnVault();
    });
    expect(sealJoinerVault).toHaveBeenCalledTimes(1);
    expect(result.current.failed).toBe(missingOwner);
    expect(joinDraft.sealBlocked).toBe(true);
    expect(
      sessionStore().getItem(liveJoinRecoveryDebtKey(vaultStore.activeTomb())),
    ).toBeNull();
    rerender({ status: "unlocked" });
    expect(result.current.sealProblem).toBeNull();
    await settleOwner();
    expect(result.current.ready).toBe(false);
    act(() => result.current.set.setName("Grace"));
    act(() => result.current.set.setCode("bcdf-ghjk"));
    expect(result.current.failed).toBe(missingOwner);
    expect(result.current.ready).toBe(false);
    act(() => result.current.setFailed(""));
    expect(result.current.failed).toBe("");
    expect(result.current.ready).toBe(false);
    await act(async () => {
      await result.current.ask();
    });
    expect(result.current.ready).toBe(false);

    sealJoinerVault.mockResolvedValueOnce(undefined);
    readLocalDirectory.mockResolvedValue(ownerDirectory);
    rerender({ status: "empty" });
    await act(async () => {
      await result.current.sealOwnVault();
    });
    rerender({ status: "unlocked" });
    await settleOwner();
    expect(result.current.failed).toBe("");
    expect(result.current.ready).toBe(true);
  });

  it("still clears an ask failure when the name changes", async () => {
    joinDraft.failed = "This browser could not make a request code";
    const { result } = renderHook(() => useAsk(link, "unlocked"));
    await settleOwner();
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

  it("asks only for an invite code on an invite link", async () => {
    const { result, rerender } = renderHook(
      ({ held }: { held: LiveLink }) => useAsk(held, "unlocked"),
      { initialProps: { held: { ...link, admission: "invite" } } },
    );
    await settleOwner();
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

  it("does not join an unlocked vault left ownerless by a failed rollback", async () => {
    readLocalDirectory.mockResolvedValue(emptyDirectory);
    const { result } = renderHook(() => useAsk(link, "unlocked"));
    expect(result.current.ready).toBe(false);
    await settleOwner();
    expect(joinDraft.sealBlocked).toBe(true);
    expect(result.current.failed).toBe(missingOwner);
    expect(result.current.ready).toBe(false);
    await act(async () => {
      await result.current.ask();
    });
    expect(joinLive).not.toHaveBeenCalled();
    expect(result.current.ready).toBe(false);
  });

  it("does not call joinLive when the owner disappears before the ask", async () => {
    const { result } = renderHook(() => useAsk(link, "unlocked"));
    await settleOwner();
    expect(result.current.ready).toBe(true);
    readLocalDirectory.mockResolvedValue(emptyDirectory);
    await act(async () => {
      await result.current.ask();
    });
    expect(joinLive).not.toHaveBeenCalled();
    expect(joinDraft.sealBlocked).toBe(true);
    expect(result.current.failed).toBe(missingOwner);
    expect(result.current.ready).toBe(false);
  });

  it("joins an unlocked vault that has an owner", async () => {
    const { result } = renderHook(() => useAsk(link, "unlocked"));
    await settleOwner();
    expect(result.current.ready).toBe(true);
    await act(async () => {
      await result.current.ask();
    });
    expect(joinLive).toHaveBeenCalledTimes(1);
    expect(joinLive).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Alex", link }),
    );
  });

  it("seals an unlocked vault that has no owner so the person can repair it", async () => {
    readLocalDirectory.mockResolvedValue(emptyDirectory);
    const { result } = renderHook(() => useAsk(link, "unlocked"));
    await settleOwner();
    expect(result.current.ready).toBe(false);
    sealJoinerVault.mockImplementationOnce(async () => {
      readLocalDirectory.mockResolvedValue(ownerDirectory as never);
    });
    await act(async () => {
      await result.current.sealOwnVault();
    });
    expect(sealJoinerVault).toHaveBeenCalledWith(
      expect.objectContaining({
        vaultStatus: "unlocked",
        cleanedName: "Alex",
      }),
    );
    await settleOwner();
    expect(joinDraft.sealBlocked).toBe(false);
    expect(result.current.ready).toBe(true);
  });

  it("keeps a locked-device seal failed when the prior tomb still has an owner", async () => {
    readLocalDirectory.mockResolvedValue(ownerDirectory);
    sealJoinerVault.mockRejectedValueOnce(new Error("rolled back"));
    const { result } = renderHook(() => useAsk(link, "locked"));
    await act(async () => {
      await result.current.sealOwnVault();
    });
    expect(sealJoinerVault).toHaveBeenCalledTimes(1);
    expect(result.current.failed).toBe("rolled back");
    expect(joinDraft.sealBlocked).toBe(false);
    expect(
      sessionStore().getItem(liveJoinRecoveryDebtKey(vaultStore.activeTomb())),
    ).toBeNull();
    expect(result.current.ready).toBe(false);

    sealJoinerVault.mockResolvedValueOnce(undefined);
    await act(async () => {
      await result.current.sealOwnVault();
    });
    expect(sealJoinerVault).toHaveBeenCalledTimes(2);
    expect(result.current.failed).toBe("");
    expect(joinDraft.sealBlocked).toBe(false);
  });

  it("keeps the recovery latch when the vault unlocks after the offer throws", async () => {
    readLocalDirectory.mockResolvedValue(emptyDirectory);
    const { result, rerender } = renderHook(
      ({ status }: { status: VaultStatus }) => useAsk(link, status),
      { initialProps: { status: "empty" as VaultStatus } },
    );
    sealJoinerVault.mockImplementationOnce(async () => {
      readLocalDirectory.mockResolvedValue(ownerDirectory as never);
      throw new LiveJoinRecoveryOfferError("offer failed");
    });
    await act(async () => {
      await result.current.sealOwnVault();
    });
    expect(result.current.failed).toBe("offer failed");
    expect(joinDraft.sealBlocked).toBe(true);

    rerender({ status: "unlocked" });
    await settleOwner();
    expect(result.current.failed).toBe("offer failed");
    expect(joinDraft.sealBlocked).toBe(true);
    expect(result.current.ready).toBe(false);
    act(() => result.current.set.setName("Grace"));
    expect(result.current.failed).toBe("offer failed");
    expect(joinDraft.sealBlocked).toBe(true);
    expect(result.current.ready).toBe(false);

    sealJoinerVault.mockResolvedValueOnce(undefined);
    await act(async () => {
      await result.current.sealOwnVault();
    });
    await settleOwner();
    expect(sealJoinerVault).toHaveBeenCalledTimes(2);
    expect(result.current.failed).toBe("");
    expect(joinDraft.sealBlocked).toBe(false);
    expect(result.current.ready).toBe(true);
  });

  it("clears a missing-owner hold when the unlocked directory has an owner", async () => {
    joinDraft.sealBlocked = true;
    joinDraft.failed = missingOwner;
    const { result } = renderHook(() => useAsk(link, "unlocked"));
    await settleOwner();
    expect(joinDraft.sealBlocked).toBe(false);
    expect(result.current.failed).toBe("");
    expect(result.current.ready).toBe(true);
  });

  it("keeps an empty-device seal failed when the recovery offer throws", async () => {
    readLocalDirectory.mockResolvedValue(emptyDirectory);
    const { result } = renderHook(() => useAsk(link, "empty"));
    sealJoinerVault.mockImplementationOnce(async () => {
      readLocalDirectory.mockResolvedValue(ownerDirectory as never);
      throw new LiveJoinRecoveryOfferError("offer failed");
    });
    await act(async () => {
      await result.current.sealOwnVault();
    });
    expect(sealJoinerVault).toHaveBeenCalledTimes(1);
    expect(result.current.failed).toBe("offer failed");
    expect(joinDraft.sealBlocked).toBe(true);
    expect(result.current.ready).toBe(false);

    sealJoinerVault.mockResolvedValueOnce(undefined);
    await act(async () => {
      await result.current.sealOwnVault();
    });
    expect(sealJoinerVault).toHaveBeenCalledTimes(2);
    expect(result.current.failed).toBe("");
    expect(joinDraft.sealBlocked).toBe(false);
  });

  it("keeps an unlocked repair failed when the recovery offer throws", async () => {
    readLocalDirectory.mockResolvedValue(emptyDirectory);
    const { result } = renderHook(() => useAsk(link, "unlocked"));
    await settleOwner();
    expect(result.current.ready).toBe(false);
    sealJoinerVault.mockImplementationOnce(async () => {
      readLocalDirectory.mockResolvedValue(ownerDirectory as never);
      throw new LiveJoinRecoveryOfferError("offer failed");
    });
    await act(async () => {
      await result.current.sealOwnVault();
    });
    await settleOwner();
    expect(sealJoinerVault).toHaveBeenCalledTimes(1);
    expect(result.current.failed).toBe("offer failed");
    expect(joinDraft.sealBlocked).toBe(true);
    expect(result.current.ready).toBe(false);

    sealJoinerVault.mockResolvedValueOnce(undefined);
    await act(async () => {
      await result.current.sealOwnVault();
    });
    await settleOwner();
    expect(sealJoinerVault).toHaveBeenCalledTimes(2);
    expect(result.current.failed).toBe("");
    expect(joinDraft.sealBlocked).toBe(false);
    expect(result.current.ready).toBe(true);
  });

  it("keeps an aborted offer failure when the directory read rejects", async () => {
    readLocalDirectory.mockResolvedValue(emptyDirectory);
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    sealJoinerVault.mockImplementationOnce(
      (input: { signal?: AbortSignal }) => {
        markStarted();
        return new Promise((_resolve, reject) => {
          const fail = () => {
            readLocalDirectory.mockRejectedValueOnce(new Error("unreadable"));
            reject(new LiveJoinRecoveryOfferError("offer failed"));
          };
          const signal = input?.signal;
          if (!signal || signal.aborted) {
            fail();
            return;
          }
          signal.addEventListener("abort", fail, { once: true });
        });
      },
    );
    const { result, unmount } = renderHook(() => useAsk(link, "empty"));
    let pending!: Promise<void>;
    await act(async () => {
      pending = result.current.sealOwnVault();
      await started;
    });
    expect(joinDraft.sealBlocked).toBe(false);
    expect(result.current.failed).toBe("");
    unmount();
    await act(async () => {
      await pending;
    });
    expect(joinDraft.sealBlocked).toBe(true);
    expect(joinDraft.failed).toBe("offer failed");

    joinDraft.name = "  Alex  ";
    readLocalDirectory.mockResolvedValue(ownerDirectory as never);
    const next = renderHook(() => useAsk(link, "unlocked"));
    await settleOwner();
    expect(next.result.current.failed).toBe("offer failed");
    expect(joinDraft.sealBlocked).toBe(true);
    expect(next.result.current.ready).toBe(false);
    await act(async () => {
      await next.result.current.ask();
    });
    expect(joinLive).not.toHaveBeenCalled();
  });

  it("does not seal again when the unlocked vault already has an owner", async () => {
    const { result } = renderHook(() => useAsk(link, "unlocked"));
    await settleOwner();
    await act(async () => {
      await result.current.sealOwnVault();
    });
    expect(sealJoinerVault).not.toHaveBeenCalled();
  });

  it("shows the passkey seal when an unlocked vault has no owner", async () => {
    readLocalDirectory.mockResolvedValue(emptyDirectory);
    Object.assign(vaultHooksSeams, {
      useVault: () => ({
        ...vaultStore.getSnapshot(),
        status: "unlocked" as const,
      }),
    });
    const view = render(<LiveJoinAskForm held={link} />);
    await settleOwner();
    const form = within(view.container);
    expect(
      form.getByRole("button", { name: "Record vault owner" }),
    ).toBeTruthy();
    expect(form.getByRole("img", { name: missingOwner })).toBeTruthy();
    expect(form.getByRole("button", { name: "Ask to join" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("shows recovery-owed copy when the open vault has an owner and the key is still owed", async () => {
    joinDraft.sealBlocked = true;
    joinDraft.failed = "Could not offer the recovery key";
    Object.assign(vaultHooksSeams, {
      useVault: () => ({
        ...vaultStore.getSnapshot(),
        status: "unlocked" as const,
      }),
    });
    const view = render(<LiveJoinAskForm held={link} />);
    await settleOwner();
    const form = within(view.container);
    expect(
      form.getByRole("button", { name: "Offer recovery key" }),
    ).toBeTruthy();
    expect(
      form.queryByRole("button", { name: "Record vault owner" }),
    ).toBeNull();
    expect(
      form.getByText(/recovery key still has to be saved before you join/),
    ).toBeTruthy();
    expect(form.getByRole("button", { name: "Ask to join" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("does not show recovery-owed join after a passkey rejection on an owned vault", async () => {
    readLocalDirectory.mockResolvedValue(ownerDirectory);
    sealJoinerVault.mockRejectedValueOnce(
      new Error("The passkey prompt was cancelled"),
    );
    const hooked = renderHook(() => useAsk(link, "locked"));
    await act(async () => {
      await hooked.result.current.sealOwnVault();
    });
    expect(
      sessionStore().getItem(liveJoinRecoveryDebtKey(vaultStore.activeTomb())),
    ).toBeNull();
    expect(joinDraft.sealBlocked).toBe(false);
    hooked.unmount();

    const during = renderUnlockedJoin();
    await settleOwner();
    const open = within(during.container);
    expect(
      open.queryByRole("button", { name: "Offer recovery key" }),
    ).toBeNull();
    expect(
      open.getByRole("img", { name: "The passkey prompt was cancelled" }),
    ).toBeTruthy();
    expect(open.getByRole("button", { name: "Ask to join" })).toHaveProperty(
      "disabled",
      true,
    );
    during.unmount();

    clearJoinDraft();
    joinDraft.name = "  Alex  ";
    const reloaded = renderUnlockedJoin();
    await settleOwner();
    const again = within(reloaded.container);
    expect(
      again.queryByRole("button", { name: "Offer recovery key" }),
    ).toBeNull();
    expect(again.getByRole("button", { name: "Ask to join" })).toHaveProperty(
      "disabled",
      false,
    );
  });

  it("shows recovery-owed join after the recovery offer throws, including a reload", async () => {
    readLocalDirectory.mockResolvedValue(emptyDirectory);
    sealJoinerVault.mockImplementationOnce(async () => {
      readLocalDirectory.mockResolvedValue(ownerDirectory as never);
      throw new LiveJoinRecoveryOfferError("Could not offer the recovery key");
    });
    const hooked = renderHook(() => useAsk(link, "empty"));
    await act(async () => {
      await hooked.result.current.sealOwnVault();
    });
    expect(
      sessionStore().getItem(liveJoinRecoveryDebtKey(vaultStore.activeTomb())),
    ).toBe("Could not offer the recovery key");
    hooked.unmount();
    joinDraft.sealBlocked = false;
    joinDraft.failed = "";
    clearJoinDraft();
    joinDraft.name = "  Alex  ";

    const view = renderUnlockedJoin();
    await settleOwner();
    const form = within(view.container);
    expect(
      form.getByRole("button", { name: "Offer recovery key" }),
    ).toBeTruthy();
    expect(form.getByRole("button", { name: "Ask to join" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("keeps a prior offer debt when a later passkey rejection hits an owned vault", async () => {
    readLocalDirectory.mockResolvedValue(emptyDirectory);
    sealJoinerVault.mockImplementationOnce(async () => {
      readLocalDirectory.mockResolvedValue(ownerDirectory as never);
      throw new LiveJoinRecoveryOfferError("offer failed");
    });
    const { result, rerender } = renderHook(
      ({ status }: { status: VaultStatus }) => useAsk(link, status),
      { initialProps: { status: "empty" as VaultStatus } },
    );
    await act(async () => {
      await result.current.sealOwnVault();
    });
    const tomb = vaultStore.activeTomb();
    expect(sessionStore().getItem(liveJoinRecoveryDebtKey(tomb))).toBe(
      "offer failed",
    );
    expect(joinDraft.sealBlocked).toBe(true);
    expect(joinDraft.recoveryTomb).toBe(tomb);

    // The directory still has an owner. A generic passkey rejection must
    // not forget the debt or lift the latch, or editing the form opens Join.
    sealJoinerVault.mockRejectedValueOnce(
      new Error("The passkey prompt was cancelled"),
    );
    await act(async () => {
      await result.current.sealOwnVault();
    });
    expect(sessionStore().getItem(liveJoinRecoveryDebtKey(tomb))).toBe(
      "offer failed",
    );
    expect(joinDraft.sealBlocked).toBe(true);
    expect(joinDraft.failed).toBe("offer failed");
    expect(joinDraft.recoveryTomb).toBe(tomb);

    rerender({ status: "unlocked" });
    await settleOwner();
    act(() => result.current.set.setName("Grace"));
    expect(joinDraft.failed).toBe("offer failed");
    expect(joinDraft.sealBlocked).toBe(true);
    expect(result.current.ready).toBe(false);
    await act(async () => {
      await result.current.ask();
    });
    expect(joinLive).not.toHaveBeenCalled();
  });

  it("scopes recovery debt to the tomb it was stored for", async () => {
    let tomb = "tomb-a";
    Object.assign(vaultHooksSeams, {
      useVaultStore: () => ({
        activeTomb: () => tomb,
      }),
    });
    readLocalDirectory.mockResolvedValue(ownerDirectory as never);
    // The same sentence on purpose. A foreign latch must not count as this
    // tomb's debt just because the words match.
    const shared = "offer failed";
    sessionStore().setItem(liveJoinRecoveryDebtKey("tomb-a"), shared);
    sessionStore().setItem(liveJoinRecoveryDebtKey("tomb-b"), shared);
    try {
      const { result, rerender } = renderHook(() => useAsk(link, "unlocked"));
      await settleOwner();
      expect(joinDraft.failed).toBe(shared);
      expect(joinDraft.sealBlocked).toBe(true);
      expect(joinDraft.recoveryTomb).toBe("tomb-a");
      await act(async () => {
        await result.current.ask();
      });
      expect(joinLive).not.toHaveBeenCalled();

      tomb = "tomb-b";
      rerender();
      await settleOwner();
      expect(joinDraft.failed).toBe(shared);
      expect(joinDraft.sealBlocked).toBe(true);
      expect(joinDraft.recoveryTomb).toBe("tomb-b");
      expect(sessionStore().getItem(liveJoinRecoveryDebtKey("tomb-a"))).toBe(
        shared,
      );
      await act(async () => {
        await result.current.ask();
      });
      expect(joinLive).not.toHaveBeenCalled();

      tomb = "tomb-c";
      rerender();
      await settleOwner();
      expect(joinDraft.sealBlocked).toBe(false);
      expect(joinDraft.failed).toBe("");
      expect(joinDraft.recoveryTomb).toBe("");
      expect(result.current.ready).toBe(true);
      expect(sessionStore().getItem(liveJoinRecoveryDebtKey("tomb-a"))).toBe(
        shared,
      );
      expect(sessionStore().getItem(liveJoinRecoveryDebtKey("tomb-b"))).toBe(
        shared,
      );
      await act(async () => {
        await result.current.ask();
      });
      expect(joinLive).toHaveBeenCalledTimes(1);
    } finally {
      sessionStore().removeItem(liveJoinRecoveryDebtKey("tomb-a"));
      sessionStore().removeItem(liveJoinRecoveryDebtKey("tomb-b"));
      sessionStore().removeItem(liveJoinRecoveryDebtKey("tomb-c"));
      joinDraft.recoveryTomb = "";
    }
  });

  it("adopts this tomb's stored debt while a foreign failure is still on the draft", async () => {
    let tomb = "tomb-a";
    Object.assign(vaultHooksSeams, {
      useVaultStore: () => ({
        activeTomb: () => tomb,
      }),
    });
    readLocalDirectory.mockResolvedValue(ownerDirectory as never);
    sessionStore().setItem(liveJoinRecoveryDebtKey("tomb-a"), "owed by a");
    sessionStore().setItem(liveJoinRecoveryDebtKey("tomb-b"), "owed by b");
    try {
      const { result, rerender } = renderHook(() => useAsk(link, "unlocked"));
      await settleOwner();
      expect(joinDraft.failed).toBe("owed by a");
      expect(joinDraft.recoveryTomb).toBe("tomb-a");
      expect(joinDraft.sealBlocked).toBe(true);

      tomb = "tomb-b";
      rerender();
      await settleOwner();
      expect(joinDraft.failed).toBe("owed by b");
      expect(joinDraft.recoveryTomb).toBe("tomb-b");
      expect(joinDraft.sealBlocked).toBe(true);
      expect(sessionStore().getItem(liveJoinRecoveryDebtKey("tomb-a"))).toBe(
        "owed by a",
      );
      expect(result.current.ready).toBe(false);
      await act(async () => {
        await result.current.ask();
      });
      expect(joinLive).not.toHaveBeenCalled();
    } finally {
      sessionStore().removeItem(liveJoinRecoveryDebtKey("tomb-a"));
      sessionStore().removeItem(liveJoinRecoveryDebtKey("tomb-b"));
      joinDraft.recoveryTomb = "";
    }
  });

  it("does not drop another tomb's recovery debt when a passkey rollback lands elsewhere", async () => {
    let tomb = "tomb-a";
    Object.assign(vaultHooksSeams, {
      useVaultStore: () => ({
        activeTomb: () => tomb,
      }),
    });
    readLocalDirectory.mockResolvedValue(ownerDirectory as never);
    sessionStore().setItem(liveJoinRecoveryDebtKey("tomb-a"), "offer failed");
    joinDraft.sealBlocked = true;
    joinDraft.failed = "offer failed";
    joinDraft.recoveryTomb = "tomb-a";
    sealJoinerVault.mockImplementationOnce(async () => {
      tomb = "tomb-rolled";
      throw new Error("rolled back");
    });
    try {
      const { result } = renderHook(() => useAsk(link, "locked"));
      await act(async () => {
        await result.current.sealOwnVault();
      });
      expect(sessionStore().getItem(liveJoinRecoveryDebtKey("tomb-a"))).toBe(
        "offer failed",
      );
      expect(
        sessionStore().getItem(liveJoinRecoveryDebtKey("tomb-rolled")),
      ).toBeNull();
      expect(joinDraft.sealBlocked).toBe(false);
      expect(joinDraft.failed).toBe("rolled back");
      expect(joinDraft.recoveryTomb).toBe("");
    } finally {
      sessionStore().removeItem(liveJoinRecoveryDebtKey("tomb-a"));
      sessionStore().removeItem(liveJoinRecoveryDebtKey("tomb-rolled"));
      joinDraft.recoveryTomb = "";
    }
  });
});
