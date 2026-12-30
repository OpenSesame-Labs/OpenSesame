import { describe, expect, it } from "vitest";
import {
  assertContextAllows,
  intersectCompartments,
  isAccessContext,
  issueAccessContext,
  publicAccessMetadata,
} from "./access/context.js";
import { overlapCast } from "./json-boundary.js";
import { DuressSessionFence } from "./session/fence.js";

function restrictedContext() {
  return {
    principalRef: "p1",
    tenantRef: null,
    vaultRef: "v1",
    compartmentRefs: ["c1"],
    deviceBindingRef: "d1",
    presentation: "restricted",
    authorizationCeiling: ["read_item"],
  } as const;
}

describe("context operation checks", () => {
  it("enforces ceiling in restricted sessions", () => {
    const epochs = {
      policyRevision: 1,
      incidentEpoch: 2,
      keyEpoch: 3,
      sessionGeneration: 4,
    };
    const ctx = issueAccessContext({
      ...restrictedContext(),
      ...epochs,
      denyOperations: [],
      profileId: "p",
      evidenceDigest: "digestdigestdigest1",
    });
    expect(() => assertContextAllows(ctx, "export_root", epochs)).toThrow(
      /ceiling/,
    );
  });
});

describe("duress fence", () => {
  it("rejects stale resolution (AT-040)", () => {
    const fence = new DuressSessionFence("test-fence");
    const activate = (incidentId: string, operation: string) =>
      fence.activate({
        incidentId,
        policyRevision: 1,
        keyEpoch: 1,
        denyOperations: [operation],
        admittedCompartmentRefs: ["c1"],
      });
    activate("i1", "export_root");
    const epoch = fence.readFence().incidentEpoch;
    activate("i2", "mint_grant");
    expect(fence.rejectStaleResolution(epoch)).toBe(true);
  });
});

describe("duress access context", () => {
  it("rejects forged JSON copies (AT-032)", () => {
    const ctx = issueAccessContext({
      ...restrictedContext(),
      denyOperations: ["export_root"],
      policyRevision: 1,
      incidentEpoch: 1,
      keyEpoch: 1,
      sessionGeneration: 1,
      profileId: "prof",
      evidenceDigest: "abc123abc123abc1",
    });
    expect(isAccessContext(ctx)).toBe(true);
    const copy = { ...publicAccessMetadata(ctx), claims: ctx.claims };
    expect(
      isAccessContext(
        overlapCast<import("./access/context.js").AccessContextProbe>(copy),
      ),
    ).toBe(false);
  });

  it("intersects compartments across incidents (AT-039)", () => {
    expect(
      intersectCompartments([
        ["a", "b"],
        ["b", "c"],
      ]),
    ).toEqual(["b"]);
  });
});
