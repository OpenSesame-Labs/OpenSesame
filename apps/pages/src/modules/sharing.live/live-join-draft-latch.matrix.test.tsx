/** @vitest-environment jsdom */
/**
 * Latch combinations after the owner read. Closing the form must keep a
 * seal latch's failure text. An empty failure is not a recovery debt, so
 * an owner still lifts a missing-owner hold. A real recovery error stays
 * latched. An empty device matches `locked`: the directory is read only
 * while the vault is unlocked.
 *
 * A seal already running is the other close. `clearJoinDraft` keeps the
 * latch, then the form unmounts and aborts the attempt. An owned vault
 * must still show the recovery sheet on the next visit. Join stays shut
 * until that offer finishes.
 *
 * A missing-owner hold is not that debt. Re-entering the seal must not
 * blank its sentence. `ensureOwnerPerson` can land an owner and then
 * `offerRecoveryKey` throws, including when the form aborts the attempt.
 * The catch has to leave a real failure, or the next visit joins with
 * the sheet skipped.
 *
 * The first seal has no latch yet. The same abort, after the owner
 * record lands and the offer throws, still has to leave that failure.
 * A blank sheet plus an owner is not a finished offer. An abort before
 * any owner lands stays a missing-owner hold.
 *
 * A directory read that throws is not an ownerless vault. An aborted
 * offer that already has words must stay latched when that read fails,
 * or the next visit that finds an owner opens Join.
 */
import type { LiveLink } from "@opensesame/app-core/lib/live/link.js";
import * as liveSession from "@opensesame/app-core/lib/live/session.js";
import * as localDirectory from "@opensesame/app-core/lib/local-directory.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { sessionStore } from "@opensesame/app-core/ports.js";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearJoinDraft, joinDraft } from "./live-hooks.js";
import {
  MISSING_OWNER,
  liveJoinRecoveryDebtKey,
  useAsk,
} from "./live-join-ask-state.js";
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

const RECOVERY_FAILED = "offer failed";

const ownerDirectory = {
  entries: [{ id: "person-1", kind: "person" }],
  memberships: [{ principalId: "person-1", role: "owner" }],
};
const emptyDirectory = { entries: [], memberships: [] };

const link: LiveLink = {
  admission: "open",
  owner: "A".repeat(87),
  secret: "A".repeat(43),
  routes: null,
};

type FailedKind = "blank" | "missing-owner" | "recovery";
type OwnerKind = "present" | "missing" | "unreadable";
type VaultKind = "unlocked" | "locked";

type LatchRow = {
  title: string;
  sealBlocked: boolean;
  failedKind: FailedKind;
  owner: OwnerKind;
  clear: boolean;
  vaultStatus: VaultKind;
};

const failedText: Record<FailedKind, string> = {
  blank: "",
  "missing-owner": MISSING_OWNER,
  recovery: RECOVERY_FAILED,
};

function rowTitle(row: Omit<LatchRow, "title">): string {
  const base = `${row.vaultStatus} sealBlocked=${row.sealBlocked} failed=${row.failedKind} owner=${row.owner} clear=${row.clear}`;
  if (row.sealBlocked && row.failedKind === "missing-owner" && row.clear) {
    return `${base} (close keeps the missing-owner hold)`;
  }
  if (
    row.sealBlocked &&
    row.failedKind === "recovery" &&
    row.owner === "present" &&
    row.clear &&
    row.vaultStatus === "unlocked"
  ) {
    return `${base} (close keeps a recovery latch; blank is not one)`;
  }
  if (
    row.sealBlocked &&
    row.failedKind === "blank" &&
    row.owner === "present" &&
    row.vaultStatus === "unlocked"
  ) {
    return `${base} (blank failure is not recovery owed)`;
  }
  return base;
}

function matrix(): LatchRow[] {
  const rows: LatchRow[] = [];
  for (const sealBlocked of [false, true]) {
    for (const failedKind of ["blank", "missing-owner", "recovery"] as const) {
      for (const owner of ["present", "missing", "unreadable"] as const) {
        for (const clear of [false, true]) {
          for (const vaultStatus of ["unlocked", "locked"] as const) {
            const row = { sealBlocked, failedKind, owner, clear, vaultStatus };
            rows.push({ ...row, title: rowTitle(row) });
          }
        }
      }
    }
  }
  return rows;
}

/**
 * What Join may show once `settleOwner` has finished. This is the contract,
 * not a copy of the current effect.
 */
function expectedLatch(row: LatchRow): {
  ready: boolean;
  sealBlocked: boolean;
  failed: string;
} {
  let sealBlocked = row.sealBlocked;
  let failed = failedText[row.failedKind];
  // Closing the form drops typed fields. A seal latch keeps its words.
  if (row.clear && !sealBlocked) failed = "";

  if (row.vaultStatus !== "unlocked") {
    return { ready: false, sealBlocked, failed };
  }

  const owned = row.owner === "present";
  if (owned) {
    const recoveryOwed =
      sealBlocked && failed.length > 0 && failed !== MISSING_OWNER;
    if (!recoveryOwed) {
      sealBlocked = false;
      if (failed === MISSING_OWNER) failed = "";
    }
  } else {
    sealBlocked = true;
    if (failed.length === 0) failed = MISSING_OWNER;
  }
  const ready = !sealBlocked && failed.length === 0 && owned;
  return { ready, sealBlocked, failed };
}

async function settleOwner(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

const readLocalDirectory = vi.spyOn(localDirectory, "readLocalDirectory");
const joinLive = vi.spyOn(liveSession, "joinLive");

function forgetStoredRecoveryDebt(): void {
  sessionStore().removeItem(liveJoinRecoveryDebtKey(vaultStore.activeTomb()));
}

beforeEach(() => {
  sealJoinerVault.mockReset();
  joinLive.mockReset();
  joinLive.mockResolvedValue(undefined as never);
  readLocalDirectory.mockReset();
  forgetStoredRecoveryDebt();
  joinDraft.sealBlocked = false;
  joinDraft.failed = "";
  joinDraft.recoveryTomb = "";
  clearJoinDraft();
  joinDraft.name = "  Alex  ";
});

afterEach(() => {
  cleanup();
  forgetStoredRecoveryDebt();
  joinDraft.sealBlocked = false;
  joinDraft.failed = "";
  joinDraft.recoveryTomb = "";
  clearJoinDraft();
});

describe("the join draft latch", () => {
  it.each(matrix())("$title", async (row) => {
    joinDraft.sealBlocked = row.sealBlocked;
    joinDraft.failed = failedText[row.failedKind];
    joinDraft.name = "  Alex  ";
    if (row.owner === "present") {
      readLocalDirectory.mockResolvedValue(ownerDirectory as never);
    } else if (row.owner === "missing") {
      readLocalDirectory.mockResolvedValue(emptyDirectory as never);
    } else {
      readLocalDirectory.mockRejectedValue(new Error("unreadable"));
    }
    if (row.clear) {
      clearJoinDraft();
      // The typed name is not part of the latch. Put it back so `ready`
      // follows the owner and the hold.
      joinDraft.name = "  Alex  ";
    }

    const { result } = renderHook(() => useAsk(link, row.vaultStatus));
    await settleOwner();

    expect({
      ready: result.current.ready,
      sealBlocked: joinDraft.sealBlocked,
      failed: joinDraft.failed,
    }).toEqual(expectedLatch(row));
  });
});

type SealClose = "clear-then-abort" | "abort-then-clear" | "abort";

const inflightRows: ReadonlyArray<{ title: string; close: SealClose }> = [
  {
    close: "clear-then-abort",
    title:
      "owned vault, recovery latch, seal running: clearJoinDraft then abort keeps the sheet",
  },
  {
    close: "abort-then-clear",
    title:
      "owned vault, recovery latch, seal running: abort then clearJoinDraft keeps the sheet",
  },
  {
    close: "abort",
    title: "owned vault, recovery latch, seal running: abort keeps the sheet",
  },
];

/**
 * The seal hangs until the form's controller aborts. Unmounting the hook
 * is that abort. `clearJoinDraft` itself does not abort.
 */
function hangSealUntilAbort(): Promise<void> {
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  sealJoinerVault.mockImplementationOnce((input: { signal?: AbortSignal }) => {
    markStarted();
    return new Promise((_resolve, reject) => {
      const fail = () => reject(new Error("aborted"));
      const signal = input?.signal;
      if (!signal || signal.aborted) {
        fail();
        return;
      }
      signal.addEventListener("abort", fail, { once: true });
    });
  });
  return started;
}

async function closeInFlightSeal(
  close: SealClose,
  unmount: () => void,
  pending: Promise<void>,
): Promise<void> {
  if (close === "clear-then-abort") {
    act(() => {
      clearJoinDraft();
    });
  }
  unmount();
  await act(async () => {
    await pending;
  });
  if (close === "abort-then-clear") {
    act(() => {
      clearJoinDraft();
    });
  }
}

/**
 * The directory gains an owner inside the seal (`ensureOwnerPerson`), then
 * the recovery offer rejects. `during` is what the sheet said while that
 * offer was still running, before the catch replaced it.
 */
function throwOfferAfterOwner(): { failed: string; sealBlocked: boolean } {
  const during = { failed: "", sealBlocked: false };
  sealJoinerVault.mockImplementationOnce(async () => {
    during.failed = joinDraft.failed;
    during.sealBlocked = joinDraft.sealBlocked;
    readLocalDirectory.mockResolvedValue(ownerDirectory as never);
    throw new LiveJoinRecoveryOfferError(RECOVERY_FAILED);
  });
  return during;
}

/**
 * The offer rejects when the form aborts, and the directory read in the
 * catch rejects too. The owner is visible only on the next visit.
 */
function hangOfferThenDirectoryReadRejects(): Promise<void> {
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  sealJoinerVault.mockImplementationOnce((input: { signal?: AbortSignal }) => {
    markStarted();
    return new Promise((_resolve, reject) => {
      const fail = () => {
        readLocalDirectory.mockRejectedValueOnce(new Error("unreadable"));
        reject(new LiveJoinRecoveryOfferError(RECOVERY_FAILED));
      };
      const signal = input?.signal;
      if (!signal || signal.aborted) {
        fail();
        return;
      }
      signal.addEventListener("abort", fail, { once: true });
    });
  });
  return started;
}

/** Same owner landing, but the offer rejects only once the form aborts. */
function hangOfferAfterOwner(): Promise<void> {
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  sealJoinerVault.mockImplementationOnce((input: { signal?: AbortSignal }) => {
    readLocalDirectory.mockResolvedValue(ownerDirectory as never);
    markStarted();
    return new Promise((_resolve, reject) => {
      const fail = () =>
        reject(new LiveJoinRecoveryOfferError(RECOVERY_FAILED));
      const signal = input?.signal;
      if (!signal || signal.aborted) {
        fail();
        return;
      }
      signal.addEventListener("abort", fail, { once: true });
    });
  });
  return started;
}

type ReenterEnd = "offer-throws" | SealClose;

const reenterRows: ReadonlyArray<{ title: string; end: ReenterEnd }> = [
  {
    end: "offer-throws",
    title:
      "missing-owner latch, seal re-enter, offer throws after the owner lands: keeps the sheet",
  },
  {
    end: "abort",
    title:
      "missing-owner latch, seal re-enter, offer aborts after the owner lands: keeps the sheet",
  },
  {
    end: "clear-then-abort",
    title:
      "missing-owner latch, seal re-enter, clearJoinDraft then abort after the owner lands: keeps the sheet",
  },
  {
    end: "abort-then-clear",
    title:
      "missing-owner latch, seal re-enter, abort then clearJoinDraft after the owner lands: keeps the sheet",
  },
];

describe("a missing-owner hold re-enters the seal", () => {
  it.each(reenterRows)("$title", async ({ end }) => {
    joinDraft.sealBlocked = true;
    joinDraft.failed = MISSING_OWNER;
    joinDraft.name = "  Alex  ";
    readLocalDirectory.mockResolvedValue(emptyDirectory as never);
    const { result, unmount } = renderHook(() => useAsk(link, "unlocked"));
    await settleOwner();
    expect(result.current.ready).toBe(false);
    expect(joinDraft.sealBlocked).toBe(true);
    expect(joinDraft.failed).toBe(MISSING_OWNER);

    if (end === "offer-throws") {
      const during = throwOfferAfterOwner();
      await act(async () => {
        await result.current.sealOwnVault();
      });
      expect(during.failed).toBe(MISSING_OWNER);
      expect(during.sealBlocked).toBe(true);
      unmount();
    } else {
      const started = hangOfferAfterOwner();
      let pending!: Promise<void>;
      await act(async () => {
        pending = result.current.sealOwnVault();
        await started;
      });
      expect(sealJoinerVault).toHaveBeenCalledTimes(1);
      // Re-entering must not blank the missing-owner sentence. That blank
      // plus the owner record is what drops the latch.
      expect(joinDraft.failed).toBe(MISSING_OWNER);
      expect(joinDraft.sealBlocked).toBe(true);
      expect(result.current.ready).toBe(false);
      await closeInFlightSeal(end, unmount, pending);
    }

    expect(joinDraft.sealBlocked).toBe(true);
    expect(joinDraft.failed).toBe(RECOVERY_FAILED);

    joinDraft.name = "  Alex  ";
    const next = renderHook(() => useAsk(link, "unlocked"));
    await settleOwner();
    expect({
      ready: next.result.current.ready,
      sealBlocked: next.result.current.sealBlocked,
      failed: next.result.current.failed,
    }).toEqual({
      ready: false,
      sealBlocked: true,
      failed: RECOVERY_FAILED,
    });
    expect(joinDraft.sealBlocked).toBe(true);
    expect(joinDraft.failed).toBe(RECOVERY_FAILED);
    await act(async () => {
      await next.result.current.ask();
    });
    expect(joinLive).not.toHaveBeenCalled();

    sealJoinerVault.mockResolvedValueOnce(undefined);
    await act(async () => {
      await next.result.current.sealOwnVault();
    });
    await settleOwner();
    expect({
      ready: next.result.current.ready,
      sealBlocked: next.result.current.sealBlocked,
      failed: next.result.current.failed,
    }).toEqual({
      ready: true,
      sealBlocked: false,
      failed: "",
    });
    await act(async () => {
      await next.result.current.ask();
    });
    expect(joinLive).toHaveBeenCalledTimes(1);
  });
});

describe("an in-flight seal aborted while the form closes", () => {
  it.each(inflightRows)("$title", async ({ close }) => {
    joinDraft.sealBlocked = true;
    joinDraft.failed = RECOVERY_FAILED;
    joinDraft.name = "  Alex  ";
    readLocalDirectory.mockResolvedValue(ownerDirectory as never);
    const started = hangSealUntilAbort();
    const { result, unmount } = renderHook(() => useAsk(link, "unlocked"));
    await settleOwner();
    expect(result.current.ready).toBe(false);
    expect(joinDraft.sealBlocked).toBe(true);
    expect(joinDraft.failed).toBe(RECOVERY_FAILED);

    let pending!: Promise<void>;
    await act(async () => {
      pending = result.current.sealOwnVault();
      await started;
    });
    expect(sealJoinerVault).toHaveBeenCalledTimes(1);
    // Re-entering the offer must not blank the sheet before the attempt ends.
    expect(joinDraft.failed).toBe(RECOVERY_FAILED);
    expect(joinDraft.sealBlocked).toBe(true);
    expect(result.current.ready).toBe(false);

    await closeInFlightSeal(close, unmount, pending);
    expect(joinDraft.sealBlocked).toBe(true);
    expect(joinDraft.failed).toBe(RECOVERY_FAILED);

    joinDraft.name = "  Alex  ";
    const next = renderHook(() => useAsk(link, "unlocked"));
    await settleOwner();
    expect({
      ready: next.result.current.ready,
      sealBlocked: next.result.current.sealBlocked,
      failed: next.result.current.failed,
    }).toEqual({
      ready: false,
      sealBlocked: true,
      failed: RECOVERY_FAILED,
    });
    expect(joinDraft.sealBlocked).toBe(true);
    expect(joinDraft.failed).toBe(RECOVERY_FAILED);
    await act(async () => {
      await next.result.current.ask();
    });
    expect(joinLive).not.toHaveBeenCalled();

    sealJoinerVault.mockResolvedValueOnce(undefined);
    await act(async () => {
      await next.result.current.sealOwnVault();
    });
    await settleOwner();
    expect({
      ready: next.result.current.ready,
      sealBlocked: next.result.current.sealBlocked,
      failed: next.result.current.failed,
    }).toEqual({
      ready: true,
      sealBlocked: false,
      failed: "",
    });
    await act(async () => {
      await next.result.current.ask();
    });
    expect(joinLive).toHaveBeenCalledTimes(1);
  });
});

const firstSealRows: ReadonlyArray<{ title: string; close: SealClose }> = [
  {
    close: "abort",
    title:
      "first seal, no latch, offer aborts after the owner lands: keeps the sheet",
  },
  {
    close: "clear-then-abort",
    title:
      "first seal, no latch, clearJoinDraft then abort after the owner lands: keeps the sheet",
  },
  {
    close: "abort-then-clear",
    title:
      "first seal, no latch, abort then clearJoinDraft after the owner lands: keeps the sheet",
  },
];

describe("a first seal aborts after the offer writes an owner", () => {
  it.each(firstSealRows)("$title", async ({ close }) => {
    joinDraft.sealBlocked = false;
    joinDraft.failed = "";
    joinDraft.name = "  Alex  ";
    readLocalDirectory.mockResolvedValue(emptyDirectory as never);
    const started = hangOfferAfterOwner();
    const { result, unmount } = renderHook(() => useAsk(link, "empty"));
    expect(joinDraft.sealBlocked).toBe(false);
    expect(result.current.ready).toBe(false);

    let pending!: Promise<void>;
    await act(async () => {
      pending = result.current.sealOwnVault();
      await started;
    });
    expect(sealJoinerVault).toHaveBeenCalledTimes(1);
    // No latch was held, so the attempt starts from a blank sheet. The
    // owner record appears inside the seal, before the offer rejects.
    expect(joinDraft.sealBlocked).toBe(false);
    expect(joinDraft.failed).toBe("");
    expect(result.current.ready).toBe(false);

    await closeInFlightSeal(close, unmount, pending);
    expect(joinDraft.sealBlocked).toBe(true);
    expect(joinDraft.failed.length).toBeGreaterThan(0);
    expect(joinDraft.failed).toBe(RECOVERY_FAILED);

    joinDraft.name = "  Alex  ";
    const next = renderHook(() => useAsk(link, "unlocked"));
    await settleOwner();
    expect({
      ready: next.result.current.ready,
      sealBlocked: next.result.current.sealBlocked,
      failed: next.result.current.failed,
    }).toEqual({
      ready: false,
      sealBlocked: true,
      failed: RECOVERY_FAILED,
    });
    expect(joinDraft.sealBlocked).toBe(true);
    expect(joinDraft.failed).toBe(RECOVERY_FAILED);
    await act(async () => {
      await next.result.current.ask();
    });
    expect(joinLive).not.toHaveBeenCalled();

    sealJoinerVault.mockResolvedValueOnce(undefined);
    await act(async () => {
      await next.result.current.sealOwnVault();
    });
    await settleOwner();
    expect({
      ready: next.result.current.ready,
      sealBlocked: next.result.current.sealBlocked,
      failed: next.result.current.failed,
    }).toEqual({
      ready: true,
      sealBlocked: false,
      failed: "",
    });
    await act(async () => {
      await next.result.current.ask();
    });
    expect(joinLive).toHaveBeenCalledTimes(1);
  });

  it("aborts before an owner lands and stays a missing-owner hold", async () => {
    joinDraft.sealBlocked = false;
    joinDraft.failed = "";
    joinDraft.name = "  Alex  ";
    readLocalDirectory.mockResolvedValue(emptyDirectory as never);
    const started = hangSealUntilAbort();
    const { result, unmount } = renderHook(() => useAsk(link, "empty"));
    let pending!: Promise<void>;
    await act(async () => {
      pending = result.current.sealOwnVault();
      await started;
    });
    expect(joinDraft.sealBlocked).toBe(false);
    unmount();
    await act(async () => {
      await pending;
    });
    expect(joinDraft.failed).toBe("");

    joinDraft.name = "  Alex  ";
    const next = renderHook(() => useAsk(link, "unlocked"));
    await settleOwner();
    expect({
      ready: next.result.current.ready,
      sealBlocked: next.result.current.sealBlocked,
      failed: next.result.current.failed,
    }).toEqual({
      ready: false,
      sealBlocked: true,
      failed: MISSING_OWNER,
    });
    await act(async () => {
      await next.result.current.ask();
    });
    expect(joinLive).not.toHaveBeenCalled();
  });

  it("aborts after the offer fails while the directory read rejects", async () => {
    joinDraft.sealBlocked = false;
    joinDraft.failed = "";
    joinDraft.name = "  Alex  ";
    readLocalDirectory.mockResolvedValue(emptyDirectory as never);
    const started = hangOfferThenDirectoryReadRejects();
    const { result, unmount } = renderHook(() => useAsk(link, "empty"));
    let pending!: Promise<void>;
    await act(async () => {
      pending = result.current.sealOwnVault();
      await started;
    });
    expect(joinDraft.sealBlocked).toBe(false);
    expect(joinDraft.failed).toBe("");

    unmount();
    await act(async () => {
      await pending;
    });
    expect(joinDraft.sealBlocked).toBe(true);
    expect(joinDraft.failed).toBe(RECOVERY_FAILED);

    joinDraft.name = "  Alex  ";
    readLocalDirectory.mockResolvedValue(ownerDirectory as never);
    const next = renderHook(() => useAsk(link, "unlocked"));
    await settleOwner();
    expect({
      ready: next.result.current.ready,
      sealBlocked: next.result.current.sealBlocked,
      failed: next.result.current.failed,
    }).toEqual({
      ready: false,
      sealBlocked: true,
      failed: RECOVERY_FAILED,
    });
    await act(async () => {
      await next.result.current.ask();
    });
    expect(joinLive).not.toHaveBeenCalled();

    sealJoinerVault.mockResolvedValueOnce(undefined);
    await act(async () => {
      await next.result.current.sealOwnVault();
    });
    await settleOwner();
    expect({
      ready: next.result.current.ready,
      sealBlocked: next.result.current.sealBlocked,
      failed: next.result.current.failed,
    }).toEqual({
      ready: true,
      sealBlocked: false,
      failed: "",
    });
    await act(async () => {
      await next.result.current.ask();
    });
    expect(joinLive).toHaveBeenCalledTimes(1);
  });
});

describe("a reload keeps the recovery debt", () => {
  it("sets storage, clears the draft, and remounts with the latch shut", async () => {
    readLocalDirectory.mockResolvedValue(ownerDirectory as never);
    sessionStore().setItem(
      liveJoinRecoveryDebtKey(vaultStore.activeTomb()),
      RECOVERY_FAILED,
    );
    clearJoinDraft();
    // The typed name is not the latch. Put it back so `ready` follows the
    // stored debt rather than an empty name.
    joinDraft.name = "  Alex  ";

    const { result } = renderHook(() => useAsk(link, "unlocked"));
    await settleOwner();

    expect(result.current.ready).toBe(false);
    expect(result.current.sealBlocked).toBe(true);
    expect(joinDraft.sealBlocked).toBe(true);
    expect(joinDraft.failed).toBe(RECOVERY_FAILED);
    await act(async () => {
      await result.current.ask();
    });
    expect(joinLive).not.toHaveBeenCalled();
  });
});

function storedRecoveryDebt(): string | null {
  return sessionStore().getItem(
    liveJoinRecoveryDebtKey(vaultStore.activeTomb()),
  );
}

describe("recovery debt follows the offer, not a passkey rejection", () => {
  it("does not store a debt or keep a recovery latch when passkey create rejects", async () => {
    readLocalDirectory.mockResolvedValue(ownerDirectory as never);
    sealJoinerVault.mockRejectedValueOnce(new Error("passkey cancelled"));
    const { result, unmount } = renderHook(() => useAsk(link, "locked"));
    await act(async () => {
      await result.current.sealOwnVault();
    });
    expect(storedRecoveryDebt()).toBeNull();
    expect(joinDraft.sealBlocked).toBe(false);
    expect(joinDraft.failed).toBe("passkey cancelled");
    unmount();

    // Reload drops the in-memory sentence. Nothing was stored, so Join opens
    // on the prior owned vault instead of "Offer recovery key".
    clearJoinDraft();
    joinDraft.name = "  Alex  ";
    const next = renderHook(() => useAsk(link, "unlocked"));
    await settleOwner();
    expect(storedRecoveryDebt()).toBeNull();
    expect({
      ready: next.result.current.ready,
      sealBlocked: next.result.current.sealBlocked,
      failed: next.result.current.failed,
    }).toEqual({
      ready: true,
      sealBlocked: false,
      failed: "",
    });
    await act(async () => {
      await next.result.current.ask();
    });
    expect(joinLive).toHaveBeenCalledTimes(1);
  });

  it("stores a debt when the recovery offer throws", async () => {
    readLocalDirectory.mockResolvedValue(emptyDirectory as never);
    sealJoinerVault.mockImplementationOnce(async () => {
      readLocalDirectory.mockResolvedValue(ownerDirectory as never);
      throw new LiveJoinRecoveryOfferError(RECOVERY_FAILED);
    });
    const { result, unmount } = renderHook(() => useAsk(link, "empty"));
    await act(async () => {
      await result.current.sealOwnVault();
    });
    expect(storedRecoveryDebt()).toBe(RECOVERY_FAILED);
    expect(joinDraft.sealBlocked).toBe(true);
    expect(joinDraft.failed).toBe(RECOVERY_FAILED);
    unmount();

    // A reload drops the draft. The session debt comes back as the latch.
    joinDraft.sealBlocked = false;
    joinDraft.failed = "";
    clearJoinDraft();
    joinDraft.name = "  Alex  ";
    const next = renderHook(() => useAsk(link, "unlocked"));
    await settleOwner();
    expect(storedRecoveryDebt()).toBe(RECOVERY_FAILED);
    expect({
      ready: next.result.current.ready,
      sealBlocked: next.result.current.sealBlocked,
      failed: next.result.current.failed,
    }).toEqual({
      ready: false,
      sealBlocked: true,
      failed: RECOVERY_FAILED,
    });
    await act(async () => {
      await next.result.current.ask();
    });
    expect(joinLive).not.toHaveBeenCalled();
  });

  it.each([
    {
      words: "passkey cancelled",
      title: "a later passkey cancel keeps the offer debt and blocks Join",
    },
    {
      words: "rolled back",
      title: "a later passkey rollback keeps the offer debt and blocks Join",
    },
  ])("$title", async ({ words }) => {
    readLocalDirectory.mockResolvedValue(emptyDirectory as never);
    sealJoinerVault.mockImplementationOnce(async () => {
      readLocalDirectory.mockResolvedValue(ownerDirectory as never);
      throw new LiveJoinRecoveryOfferError(RECOVERY_FAILED);
    });
    const { result } = renderHook(() => useAsk(link, "empty"));
    await act(async () => {
      await result.current.sealOwnVault();
    });
    expect(storedRecoveryDebt()).toBe(RECOVERY_FAILED);
    expect(joinDraft.sealBlocked).toBe(true);
    expect(joinDraft.recoveryTomb).toBe(vaultStore.activeTomb());

    // Owner is already in the directory. Forgetting the debt here and
    // clearing the latch is what lets the next ask join with the key owed.
    sealJoinerVault.mockRejectedValueOnce(new Error(words));
    await act(async () => {
      await result.current.sealOwnVault();
    });
    expect(storedRecoveryDebt()).toBe(RECOVERY_FAILED);
    expect(joinDraft.sealBlocked).toBe(true);
    expect(joinDraft.failed).toBe(RECOVERY_FAILED);
    expect(joinDraft.recoveryTomb).toBe(vaultStore.activeTomb());

    const next = renderHook(() => useAsk(link, "unlocked"));
    await settleOwner();
    expect({
      ready: next.result.current.ready,
      sealBlocked: next.result.current.sealBlocked,
      failed: next.result.current.failed,
    }).toEqual({
      ready: false,
      sealBlocked: true,
      failed: RECOVERY_FAILED,
    });
    await act(async () => {
      await next.result.current.ask();
    });
    expect(joinLive).not.toHaveBeenCalled();
  });
});
