import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { BudgetError } from "./errors.js";
import { createBudgetLedger } from "./ledger.js";
import { createInMemoryBudgetStore } from "./store.js";
import { conserves } from "./types.js";

function sharedLedger(ceiling: bigint) {
  const ledger = createBudgetLedger(createInMemoryBudgetStore());
  ledger.openNode({ nodeId: "root", ceiling, strategy: "shared_counter" });
  for (const nodeId of ["a", "b"]) {
    ledger.openNode({
      nodeId,
      parentId: "root",
      ceiling: 0n,
      strategy: "shared_counter",
    });
  }
  return ledger;
}

describe("conservation identity", () => {
  it("keeps disjoint buckets summing to ceiling under shared reserves", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 500n }),
        fc.array(fc.bigInt({ min: 1n, max: 200n }), {
          minLength: 1,
          maxLength: 12,
        }),
        (ceiling, amounts) => {
          const l = sharedLedger(ceiling);
          let spent = 0n;
          for (const [i, amount] of amounts.entries()) {
            const nodeId = i % 2 === 0 ? "a" : "b";
            try {
              l.reserve({ attemptId: `t-${i}`, nodeId, amount });
              spent += amount;
            } catch (error) {
              expect(error).toBeInstanceOf(BudgetError);
            }
          }

          const root = l.project("root");
          expect(root).toBeDefined();
          if (root === undefined) return;
          expect(conserves(root)).toBe(true);
          expect(root.locallyAvailable + root.reservedToChildren).toBe(ceiling);
          expect(spent).toBeLessThanOrEqual(ceiling);
          expect(root.reservedToChildren).toBe(spent);
        },
      ),
      { numRuns: 50 },
    );
  });

  it("never lets two sequential full-remainder reserves both succeed", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: 10_000n }), (remainder) => {
        const l = sharedLedger(remainder);
        const outcomes: boolean[] = [];
        for (const [attemptId, nodeId] of [
          ["r1", "a"],
          ["r2", "b"],
        ] as const) {
          try {
            l.reserve({ attemptId, nodeId, amount: remainder });
            outcomes.push(true);
          } catch (error) {
            expect(error).toBeInstanceOf(BudgetError);
            outcomes.push(false);
          }
        }

        const successes = outcomes.filter(Boolean).length;
        expect(successes).toBe(1);
        const root = l.project("root");
        expect(root).toBeDefined();
        if (root === undefined) return;
        expect(conserves(root)).toBe(true);
        expect(root.locallyAvailable).toBe(0n);
      }),
      { numRuns: 40 },
    );
  });

  it("exclusive allocations never mint authority beyond the parent ceiling", () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 300n }),
        fc.array(fc.bigInt({ min: 1n, max: 150n }), {
          minLength: 1,
          maxLength: 8,
        }),
        (ceiling, slices) => {
          const l = createBudgetLedger(createInMemoryBudgetStore());
          l.openNode({
            nodeId: "root",
            ceiling,
            strategy: "exclusive_allocation",
          });

          let allocated = 0n;
          for (const [i, amount] of slices.entries()) {
            const childId = `c${i}`;
            l.openNode({
              nodeId: childId,
              parentId: "root",
              ceiling: 0n,
              strategy: "shared_counter",
            });
            try {
              l.allocateExclusive({ parentId: "root", childId, amount });
              allocated += amount;
            } catch (error) {
              expect(error).toBeInstanceOf(BudgetError);
            }
          }

          const root = l.project("root");
          expect(root).toBeDefined();
          if (root === undefined) return;
          expect(conserves(root)).toBe(true);
          expect(allocated).toBeLessThanOrEqual(ceiling);
          expect(root.reservedToChildren).toBe(allocated);
          expect(root.locallyAvailable).toBe(ceiling - allocated);
        },
      ),
      { numRuns: 40 },
    );
  });
});

describe("WAL-D03 concurrent remainder", () => {
  it("two concurrent six-unit spends against ten remaining grant at most one", async () => {
    const l = sharedLedger(10n);
    const results = await Promise.allSettled([
      Promise.resolve().then(() =>
        l.reserve({ attemptId: "six-a", nodeId: "a", amount: 6n }),
      ),
      Promise.resolve().then(() =>
        l.reserve({ attemptId: "six-b", nodeId: "b", amount: 6n }),
      ),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    const root = l.project("root");
    expect(root && conserves(root)).toBe(true);
    expect(root?.reservedToChildren).toBe(6n);
    expect(root?.locallyAvailable).toBe(4n);
  });
});
