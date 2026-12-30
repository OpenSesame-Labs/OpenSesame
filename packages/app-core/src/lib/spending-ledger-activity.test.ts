/** @vitest-environment jsdom */
import { mintVaultKey } from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryStorage } from "../test-host.js";
import {
  ACTIVITY_LOG_PATH,
  activitySeams,
  flushActivityLog,
  listActivityEvents,
} from "./activity-log.js";
import { kvDelete } from "./kv.js";
import {
  clearSpendingLedgerStorage,
  createBudget,
  getSpendingLedger,
  resetSpendingLedgerCache,
} from "./spending-ledger.js";
import {
  INDEX_PATH,
  PERSONAL_TOMB,
  lockAllTombs,
  tombFileKey,
  unlockTomb,
  vfsFlush,
} from "./vfs.js";
import {
  assignInstrumentBudget,
  budgetIdForInstrument,
  clearInstrumentBudgets,
  instrumentIdsForBudget,
  setBudgetInstruments,
  unbindBudget,
} from "./wallet-assignments.js";

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function walletEvents(): Promise<string[]> {
  await flushActivityLog();
  const events = await listActivityEvents(PERSONAL_TOMB);
  return events
    .filter((event) => event.category === "wallet")
    .map((event) => event.summary);
}

/**
 * Activity listed "Wallet budget updated" three times beside a Wallet that
 * said "No budgets yet": the ledger is written back whenever it is read,
 * and every write was logged as an update.
 */
describe("wallet budget activity", () => {
  beforeEach(async () => {
    clearSpendingLedgerStorage();
    resetSpendingLedgerCache();
    await vfsFlush();
    lockAllTombs();
    kvDelete(tombFileKey(PERSONAL_TOMB, ACTIVITY_LOG_PATH));
    kvDelete(tombFileKey(PERSONAL_TOMB, INDEX_PATH));
    const { vaultKey } = await mintVaultKey();
    unlockTomb(PERSONAL_TOMB, vaultKey);
    activitySeams.activeTomb = () => PERSONAL_TOMB;
  });

  afterEach(() => {
    activitySeams.activeTomb = () => null;
    clearSpendingLedgerStorage();
    resetSpendingLedgerCache();
  });

  it("logs nothing when an empty ledger is only read", async () => {
    getSpendingLedger().transact(() => {});
    expect(await walletEvents()).toEqual([]);
  });

  it("logs a budget that was actually created", async () => {
    createBudget({ name: "Groceries", ceiling: 250n });
    expect(await walletEvents()).toEqual(["Wallet budget updated"]);
  });
});

describe("wallet assignments", () => {
  beforeEach(clearInstrumentBudgets);
  afterEach(clearInstrumentBudgets);
  it("binds a vault item to a budget and lists both directions", () => {
    assignInstrumentBudget("itm_card", "b-1");
    expect(budgetIdForInstrument("itm_card")).toBe("b-1");
    expect(instrumentIdsForBudget("b-1")).toEqual(["itm_card"]);
    setBudgetInstruments("b-1", ["itm_card", "itm_bank"]);
    expect(instrumentIdsForBudget("b-1")).toEqual(["itm_card", "itm_bank"]);
    unbindBudget("b-1");
    expect(budgetIdForInstrument("itm_card")).toBeNull();
  });
});
