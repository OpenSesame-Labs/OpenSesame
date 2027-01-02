import { mintVaultKey } from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryStorage } from "../test-host.js";
import {
  ACTIVITY_LOG_PATH,
  type RecordActivityInput,
  activitySeams,
  emitActivity,
  flushActivityLog,
  listActivityEvents,
  recordActivityEvent,
} from "./activity-log.js";
import { kvDelete } from "./kv.js";
import * as ledger from "./spending-ledger.js";
import * as vfs from "./vfs.js";
import * as assignments from "./wallet-assignments.js";

const tomb = vfs.PERSONAL_TOMB;
const record = (input: RecordActivityInput) => recordActivityEvent(tomb, input);
const events = () => listActivityEvents(tomb);
const types = async () => (await events()).map((row) => row.type);
const settings = {
  category: "settings",
  type: "settings.updated",
  summary: "Settings updated",
} as const;

beforeEach(async () => {
  vi.stubGlobal("localStorage", memoryStorage());
  await vfs.vfsFlush();
  vfs.lockAllTombs();
  for (const path of [ACTIVITY_LOG_PATH, vfs.INDEX_PATH]) {
    kvDelete(vfs.tombFileKey(tomb, path));
  }
  vi.spyOn(activitySeams, "activeTomb").mockReturnValue(null);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function unlock() {
  vfs.unlockTomb(tomb, (await mintVaultKey()).vaultKey);
}

describe("activity log", () => {
  it("scrubs a secret a caller left in the summary or the target", async () => {
    await unlock();
    const rows = await record({
      category: "request",
      type: "request.failed",
      summary:
        "claim failed: https://app.example/claim#token=osc_clm_AbC.s3cr3tpart",
      targetType: "claim",
      targetId: "https://x.example/cb?code=abc123",
    });
    expect(JSON.stringify(rows)).not.toMatch(/osc_clm_|s3cr3tpart|abc123/);
    expect(rows[0]?.summary).toContain("claim failed");
  });

  it("seals events under the vault and ignores emit without a tomb", async () => {
    emitActivity({ ...settings, summary: "should not land" });
    await unlock();
    const first = await record({
      category: "request",
      type: "request.inbound.created",
      summary: "Inbound access request received",
      outcome: "info",
      targetType: "access_request",
      targetId: "req-1",
    });
    expect(first).toHaveLength(1);
    expect(first[0]?.summary).toBe("Inbound access request received");
    vi.mocked(activitySeams.activeTomb).mockReturnValue(tomb);
    emitActivity({ ...settings, outcome: "succeeded" });
    await flushActivityLog();
    expect(await types()).toEqual([settings.type, "request.inbound.created"]);
  });

  it("keeps both events from overlapping appends", async () => {
    await unlock();
    await Promise.all([
      record({ ...settings, summary: "First append" }),
      record({
        category: "vault",
        type: "vault.unlocked",
        summary: "Second append",
      }),
    ]);
    const listed = await events();
    expect(listed.map((row) => row.summary).sort()).toEqual([
      "First append",
      "Second append",
    ]);
  });
});

describe("activity log repeats", () => {
  beforeEach(unlock);
  const changed = {
    category: "identity",
    type: "identity.changed",
    summary: "People, devices or access changed",
  } as const;

  for (const [name, parallel] of [
    ["folds a burst of the same event into one line", false],
    ["still folds a burst that starts together", true],
  ] as const) {
    it(name, async () => {
      if (parallel) await Promise.all([record(changed), record(changed)]);
      else {
        for (let index = 0; index < 5; index++) await record(changed);
      }
      expect(await types()).toEqual(["identity.changed"]);
    });
  }

  it("keeps two different events that start together", async () => {
    await Promise.all([
      record(changed),
      record({
        category: "vault",
        type: "vault.secret.created",
        summary: "A new secret was generated: Deploy key",
        targetType: "secret",
        targetId: "secret-1",
      }),
    ]);
    expect((await types()).sort()).toEqual([
      changed.type,
      "vault.secret.created",
    ]);
  });

  it("keeps a repeat once something else happened between", async () => {
    for (const input of [changed, settings, changed]) await record(input);
    expect(await types()).toEqual([changed.type, settings.type, changed.type]);
  });
});

describe("wallet budget activity", () => {
  function resetLedger() {
    ledger.clearSpendingLedgerStorage();
    ledger.resetSpendingLedgerCache();
  }
  beforeEach(async () => {
    resetLedger();
    // Wallet writes also run in hosts without Web Locks.
    vi.stubGlobal("navigator", {});
    await unlock();
    vi.mocked(activitySeams.activeTomb).mockReturnValue(tomb);
  });
  afterEach(() => {
    vi.mocked(activitySeams.activeTomb).mockReturnValue(null);
    resetLedger();
  });

  // A read may write an empty ledger back without changing a budget.
  it("logs nothing when an empty ledger is only read", async () => {
    ledger.getSpendingLedger().transact(() => {});
    expect(await walletEvents()).toEqual([]);
  });

  it("logs a budget that was actually created", async () => {
    ledger.createBudget({ name: "Groceries", ceiling: 250n });
    expect(await walletEvents()).toEqual(["Wallet budget updated"]);
  });

  async function walletEvents() {
    await flushActivityLog();
    return (await events())
      .filter((row) => row.category === "wallet")
      .map((row) => row.summary);
  }
});

describe("wallet assignments", () => {
  beforeEach(assignments.clearInstrumentBudgets);
  afterEach(assignments.clearInstrumentBudgets);
  it("binds a vault item to a budget and lists both directions", () => {
    const budget = "b-1";
    const instruments = () => assignments.instrumentIdsForBudget(budget);
    assignments.assignInstrumentBudget("itm_card", budget);
    expect(assignments.budgetIdForInstrument("itm_card")).toBe("b-1");
    expect(instruments()).toEqual(["itm_card"]);
    assignments.setBudgetInstruments(budget, ["itm_card", "itm_bank"]);
    expect(instruments()).toEqual(["itm_card", "itm_bank"]);
    assignments.unbindBudget(budget);
    expect(assignments.budgetIdForInstrument("itm_card")).toBeNull();
  });
});
