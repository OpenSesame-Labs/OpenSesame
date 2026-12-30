import { describe, expect, it } from "vitest";
import {
  combineRecoveryShares,
  countIndependentCustodians,
  roleAllows,
  splitRecoverySecret,
} from "./recovery/custody.js";

describe("recovery shares", () => {
  it("reconstructs 2-of-3 and rejects one share (AT-065/066)", async () => {
    const secret = crypto.getRandomValues(new Uint8Array(32));
    const macKey = crypto.getRandomValues(new Uint8Array(32));
    const binding = {
      threshold: 2,
      generation: 1,
      vaultRef: "v1",
      compartmentRef: "c1",
      policyRevision: 1,
      keyEpoch: 1,
    };
    const shares = await splitRecoverySecret({
      ...binding,
      secret,
      total: 3,
      macKey,
    });
    const combine = (count: number) =>
      combineRecoveryShares({
        shares: shares.slice(0, count),
        macKey,
        expect: binding,
      });
    await expect(combine(1)).rejects.toThrow(/insufficient/);
    const out = await combine(2);
    expect([...out]).toEqual([...secret]);
    const scope = { scopeRef: "c1", generation: 1 };
    const custodians = ["a", "b"].map((principalRef) => ({
      ...scope,
      principalRef,
      role: "key_custodian" as const,
      custodyDomain: "icloud-sync",
    }));
    expect(countIndependentCustodians(custodians)).toBe(1);
    expect(
      roleAllows(
        {
          principalRef: "r",
          role: "alert_recipient",
          custodyDomain: "phone",
          ...scope,
        },
        "release_share",
      ),
    ).toBe(false);
  });
});
