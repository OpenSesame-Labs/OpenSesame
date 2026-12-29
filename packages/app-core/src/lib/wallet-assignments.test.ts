/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryStorage } from "../test-host.js";
import {
  assignInstrumentBudget,
  budgetIdForInstrument,
  clearInstrumentBudgets,
  instrumentIdsForBudget,
  setBudgetInstruments,
  unbindBudget,
} from "./wallet-assignments.js";

describe("wallet assignments", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", memoryStorage());
    clearInstrumentBudgets();
  });
  afterEach(() => {
    clearInstrumentBudgets();
  });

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
