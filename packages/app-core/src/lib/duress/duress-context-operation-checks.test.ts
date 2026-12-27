import { describe, expect, it } from "vitest";
import { assertContextAllows, issueAccessContext } from "./access/context.js";
import { DuressSessionFence } from "./session/fence.js";

describe("context operation checks", () => {
  it("enforces ceiling in restricted sessions", () => {
    const ctx = issueAccessContext({
      principalRef: "p1",
      tenantRef: null,
      vaultRef: "v1",
      compartmentRefs: ["c1"],
      deviceBindingRef: "d1",
      presentation: "restricted",
      authorizationCeiling: ["read_item"],
      denyOperations: [],
      policyRevision: 1,
      incidentEpoch: 2,
      keyEpoch: 3,
      sessionGeneration: 4,
      profileId: "p",
      evidenceDigest: "digestdigestdigest1",
    });
    expect(() =>
      assertContextAllows(ctx, "export_root", {
        policyRevision: 1,
        incidentEpoch: 2,
        keyEpoch: 3,
        sessionGeneration: 4,
      }),
    ).toThrow(/ceiling/);
  });
});

describe("duress fence", () => {
  it("rejects stale resolution (AT-040)", () => {
    const fence = new DuressSessionFence("test-fence");
    fence.activate({
      incidentId: "i1",
      policyRevision: 1,
      keyEpoch: 1,
      denyOperations: ["export_root"],
      admittedCompartmentRefs: ["c1"],
    });
    const epoch = fence.readFence().incidentEpoch;
    fence.activate({
      incidentId: "i2",
      policyRevision: 1,
      keyEpoch: 1,
      denyOperations: ["mint_grant"],
      admittedCompartmentRefs: ["c1"],
    });
    expect(fence.rejectStaleResolution(epoch)).toBe(true);
  });
});
