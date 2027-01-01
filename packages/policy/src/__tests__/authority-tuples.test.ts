import type { AuthorityGrant } from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import {
  planGrantTupleBackfill,
  planRealmTupleBackfill,
  planTupleBackfillRollback,
} from "../authority-tuple-backfill.js";
import { grantToOpenFgaTuples } from "../authority-tuples.js";

function grant(overrides: Partial<AuthorityGrant> = {}): AuthorityGrant {
  return {
    id: "grn_1",
    version: 1,
    issuerPrincipalId: "prn_issuer",
    beneficiaryPrincipalId: "prn_bene",
    actorId: null,
    clientId: null,
    actorInstanceId: null,
    proofKeyThumbprint: null,
    organizationId: "org_1",
    projectId: "prj_1",
    environmentId: null,
    connectionId: "conn_1",
    actions: ["secret.read"],
    resources: ["vault/item/*"],
    constraints: {
      audiences: ["host"],
      notBefore: null,
      expiresAt: new Date("2026-12-01T00:00:00Z"),
      requiredAssurance: null,
      authenticationMaxAgeSeconds: null,
      allowedNetworks: [],
      parameterRulesDigest: null,
      budgets: {},
      maximumDelegationDepth: 2,
      offlineUse: "forbidden",
      rawCredentialExport: false,
    },
    parentGrantId: null,
    delegationDepth: 0,
    createdAt: new Date("2026-09-01T00:00:00Z"),
    revokedAt: null,
    ...overrides,
  };
}

const revoked = () => ({ revokedAt: new Date("2026-09-02T00:00:00Z") });
function unscoped(resource: string) {
  return { connectionId: null, projectId: null, resources: [resource] };
}
const cohort = () => unscoped("cohort:platform");
function tuple(relation: string, object: string) {
  return { user: "user:prn_bene", relation, object };
}

function project(overrides: Partial<AuthorityGrant> = {}) {
  const result = grantToOpenFgaTuples(grant(overrides));
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.code);
  return result.tuples;
}

describe("grantToOpenFgaTuples (GA-F-02)", () => {
  it("projects connection#user and project#viewer for a read grant", () => {
    expect(project()).toEqual([
      tuple("user", "connection:conn_1"),
      tuple("viewer", "project:prj_1"),
    ]);
  });
  it("does not double-prefix connection or project ids that already carry a type", () => {
    const tuples = project({
      connectionId: "connection:1",
      projectId: "project:alpha",
    });
    expect(tuples).toContainEqual(tuple("user", "connection:1"));
    expect(tuples).toContainEqual(tuple("viewer", "project:alpha"));
  });
  it("raises project relation to developer for writeish actions", () => {
    expect(
      project({ actions: ["secret.write", "secret.read"] }),
    ).toContainEqual(tuple("developer", "project:prj_1"));
  });
  it("projects typed vault_item resources as reader/writer", () => {
    const resource = "vault_item:row_1";
    expect(project({ ...unscoped(resource), actions: ["item.read"] })).toEqual([
      tuple("reader", resource),
    ]);
  });
  it.each([
    [
      "refuses cohort-shaped resources (never a grantee)",
      cohort,
      "cohort_grantee",
    ],
    ["projects nothing for a revoked grant", revoked, "revoked"],
    [
      "refuses an unscoped grant with only opaque resources",
      () => unscoped("vault/item/*"),
      "unmapped_scope",
    ],
  ] as const)("%s", (_, overrides, code) => {
    const result = grantToOpenFgaTuples(grant(overrides()));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(code);
  });
});

describe("authority tuple backfill plan (GA-F-04)", () => {
  it("plans writes for an active connection-scoped grant", () => {
    const plan = planGrantTupleBackfill(grant());
    expect(plan.quarantine).toBeNull();
    expect(plan.writes.length).toBeGreaterThan(0);
    expect(plan.writes.every((w) => w.op === "write")).toBe(true);
    expect(plan.writes[0]?.grantId).toBe("grn_1");
  });

  it.each([
    ["quarantines revoked grants instead of writing", revoked, "revoked"],
    ["quarantines cohort-shaped resources", cohort, "cohort_grantee"],
  ] as const)("%s", (_, overrides, reason) => {
    const plan = planGrantTupleBackfill(grant(overrides()));
    expect(plan.writes).toEqual([]);
    expect(plan.quarantine?.reason).toBe(reason);
  });
  it("aggregates a realm page and rolls back only planned writes", () => {
    const active = grant({ id: "grn_a" });
    const inactive = grant({ id: "grn_b", ...revoked() });
    const realm = planRealmTupleBackfill([active, inactive]);
    expect(realm.quarantines).toHaveLength(1);
    expect(realm.quarantines[0]?.grantId).toBe("grn_b");
    expect(realm.writes.every((w) => w.grantId === "grn_a")).toBe(true);

    const rollback = planTupleBackfillRollback(realm.writes);
    expect(rollback.deletes).toHaveLength(realm.writes.length);
    expect(rollback.deletes.every((d) => d.op === "delete")).toBe(true);
  });
});
