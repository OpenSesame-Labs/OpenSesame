/** @vitest-environment jsdom */
/**
 * Latch combinations after the owner read. Closing the form must keep a
 * seal latch's failure text. An empty failure is not a recovery debt, so
 * an owner still lifts a missing-owner hold. A real recovery error stays
 * latched. An empty device matches `locked`: the directory is read only
 * while the vault is unlocked.
 */
import type { LiveLink } from "@opensesame/app-core/lib/live/link.js";
import * as liveSession from "@opensesame/app-core/lib/live/session.js";
import * as localDirectory from "@opensesame/app-core/lib/local-directory.js";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearJoinDraft, joinDraft } from "./live-hooks.js";
import { MISSING_OWNER, useAsk } from "./live-join-ask-state.js";

const sealJoinerVault = vi.hoisted(() => vi.fn());

vi.mock("./live-join-vault-seal.js", () => ({
  sealJoinerVault,
}));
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

beforeEach(() => {
  sealJoinerVault.mockReset();
  joinLive.mockReset();
  joinLive.mockResolvedValue(undefined as never);
  readLocalDirectory.mockReset();
  joinDraft.sealBlocked = false;
  joinDraft.failed = "";
  clearJoinDraft();
  joinDraft.name = "  Alex  ";
});

afterEach(() => {
  cleanup();
  joinDraft.sealBlocked = false;
  joinDraft.failed = "";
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
