import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { kvSeams } from "../../kv.js";
import {
  ACCEPTED_POLICY_KEY,
  type AcceptedPolicyRecord,
  checkRevision,
  compareRevisions,
  readAcceptedPolicy,
  recordAcceptedPolicy,
} from "./accepted-revision.js";
import {
  LIMITATIONS,
  OFFLINE_ENVELOPE,
  offlineAllowance,
  policyValidity,
} from "./expiry.js";
import {
  classifyPolicySource,
  provenanceCopy,
  provenanceMayGovern,
} from "./provenance.js";

const D1 = `sha256:${"1".repeat(64)}`;
const D2 = `sha256:${"2".repeat(64)}`;
const accepted: AcceptedPolicyRecord = {
  instanceId: "inst-family",
  revision: "2026-09-22.3",
  digest: D1,
  provenance: "signed-import",
  acceptedAt: "2026-09-22T12:00:00.000Z",
};

const original = { ...kvSeams };
const durable = new Map<string, string>();

describe("accepted revision record (S03)", () => {
  beforeEach(() => {
    durable.clear();
    Object.assign(kvSeams, {
      kvGet: (key: string) => durable.get(key) ?? null,
      kvSetDurable: async (key: string, value: string) => {
        durable.set(key, value);
      },
    });
  });
  afterEach(() => {
    Object.assign(kvSeams, original);
  });

  it("round-trips through the documented key and rejects garbage", async () => {
    expect(readAcceptedPolicy()).toBeNull();
    await recordAcceptedPolicy(accepted);
    expect(durable.has(ACCEPTED_POLICY_KEY)).toBe(true);
    expect(readAcceptedPolicy()).toEqual(accepted);
    durable.set(ACCEPTED_POLICY_KEY, "{not json");
    expect(readAcceptedPolicy()).toBeNull();
    durable.set(
      ACCEPTED_POLICY_KEY,
      JSON.stringify({ ...accepted, digest: "md5:x" }),
    );
    expect(readAcceptedPolicy()).toBeNull();
    durable.set(
      ACCEPTED_POLICY_KEY,
      JSON.stringify({ ...accepted, provenance: "trusted" }),
    );
    expect(readAcceptedPolicy()).toBeNull();
    await expect(
      recordAcceptedPolicy({ ...accepted, acceptedAt: "not a time" }),
    ).rejects.toThrow();
  });

  it("orders revisions numerically where it can", () => {
    expect(compareRevisions("9", "10")).toBe(-1);
    expect(compareRevisions("2026.09.22-3", "2026.09.22-2")).toBe(1);
    expect(compareRevisions("family-r1", "family-r1")).toBe(0);
    expect(compareRevisions("family-r2", "family-r10")).toBe(-1);
    expect(compareRevisions("a", "a.1")).toBe(-1);
    expect(compareRevisions("b", "a")).toBe(1);
  });

  it("TRUST-05: an older revision is a rollback, including a restored copy", () => {
    // A restored backup can carry a record newer than the served document.
    for (const candidate of [
      { revision: "2026-09-22.2" },
      { revision: "2026-09-21.9" },
      { revision: "2026-09-22.1", digest: D2 },
    ])
      expect(checkRevision({ ...accepted, ...candidate }, accepted)).toBe(
        "rollback",
      );
  });

  it("TRUST-06: the same revision with a different digest is a conflict", () => {
    expect(checkRevision({ ...accepted, digest: D2 }, accepted)).toBe(
      "conflict-same-revision",
    );
    expect(checkRevision(accepted, accepted)).toBe("ok");
  });

  it("accepts a newer revision, a first acceptance, and refuses another instance", () => {
    expect(
      checkRevision(
        { ...accepted, revision: "2026-09-22.4", digest: D2 },
        accepted,
      ),
    ).toBe("ok");
    expect(checkRevision(accepted, null)).toBe("ok");
    expect(
      checkRevision(
        { ...accepted, instanceId: "inst-other", revision: "99" },
        accepted,
      ),
    ).toBe("wrong-instance");
  });
});

const WINDOW = {
  notBefore: "2026-09-01T00:00:00.000Z",
  expires: "2026-10-01T00:00:00.000Z",
};

describe("policy validity and the offline envelope (S03, TRUST-09/10)", () => {
  it("judges the window by the supplied clock only", () => {
    expect(policyValidity(WINDOW, "2026-09-15T00:00:00.000Z")).toBe("valid");
    expect(policyValidity(WINDOW, "2026-08-31T23:59:59.000Z")).toBe(
      "not-yet-valid",
    );
    expect(policyValidity(WINDOW, "2026-10-01T00:00:00.000Z")).toBe("expired");
    expect(policyValidity({}, "2026-09-15T00:00:00.000Z")).toBe("valid");
    expect(policyValidity(WINDOW, "soon")).toBe("malformed-time");
    expect(
      policyValidity({ expires: "never" }, "2026-09-15T00:00:00.000Z"),
    ).toBe("malformed-time");
  });

  it("an expired policy keeps running and keeps governing but accepts nothing new", () => {
    for (const [state, acceptNew] of [
      ["valid", true],
      ["expired", false],
    ] as const) {
      expect(offlineAllowance(state)).toEqual({
        keepRunning: true,
        acceptNew,
        remainsCeiling: true,
      });
    }
    expect(offlineAllowance("not-yet-valid").acceptNew).toBe(false);
    for (const allowance of Object.values(OFFLINE_ENVELOPE)) {
      // No validity state ever drops the ceiling back to personal-local.
      expect(allowance.remainsCeiling).toBe(true);
    }
  });

  it("states its limitations in product copy", () => {
    expect(LIMITATIONS.length).toBeGreaterThanOrEqual(3);
    expect(LIMITATIONS.join(" ")).toMatch(/storage/i);
    expect(LIMITATIONS.join(" ")).toMatch(/clock/i);
  });
});

describe("provenance (S03)", () => {
  it("classifies sources without inferring from content", () => {
    expect(classifyPolicySource({ kind: "none" })).toBe("personal-local");
    expect(classifyPolicySource({ kind: "runtime-config" })).toBe(
      "same-origin-deployment",
    );
    expect(
      classifyPolicySource({ kind: "signed-import", verified: true }),
    ).toBe("signed-import");
    expect(
      classifyPolicySource({ kind: "signed-import", verified: false }),
    ).toBe("invitation-unverified");
    for (const [verified, fingerprintConfirmed, expected] of [
      [true, false, "invitation-unverified"],
      [false, true, "invitation-unverified"],
      [true, true, "signed-import"],
    ] as const) {
      expect(
        classifyPolicySource({
          kind: "invitation",
          verified,
          fingerprintConfirmed,
        }),
      ).toBe(expected);
    }
  });

  it("labels a same-origin deployment honestly and never calls it verified", () => {
    const deployment = provenanceCopy("same-origin-deployment");
    expect(deployment.trust).toBe("deployment");
    expect(deployment.claim).not.toMatch(/verified/i);
    expect(provenanceCopy("signed-import").trust).toBe("verified");
    expect(provenanceCopy("invitation-unverified").claim).toMatch(
      /fingerprint/i,
    );
    expect(provenanceMayGovern("invitation-unverified")).toBe(false);
    expect(provenanceMayGovern("same-origin-deployment")).toBe(true);
  });
});
