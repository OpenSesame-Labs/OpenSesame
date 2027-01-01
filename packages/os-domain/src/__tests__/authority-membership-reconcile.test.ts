import { describe, expect, it } from "vitest";
import { planProjectMembershipReconcile } from "../authority-membership-reconcile.js";
import type { ProjectRole } from "../types.js";

const memberEdge = {
  organizationId: "org_1",
  cohortId: "project:prj_1",
  subjectPrincipalId: "prn_a",
  relation: "member",
  subjectKind: "person",
  source: "project_membership_reconcile",
  issuingAuthority: "identity.project_memberships",
  role: "member",
} as const;

function reconcile(
  role: ProjectRole | null,
  existing: boolean,
  projectKind: "personal" | "standard" = "standard",
) {
  const membership = {
    projectId: "prj_1",
    principalId: "prn_a",
    createdAt: new Date("2026-09-01T00:00:00Z"),
    updatedAt: new Date("2026-09-01T00:00:00Z"),
  };
  return planProjectMembershipReconcile({
    organizationId: "org_1",
    projectId: projectKind === "personal" ? "prj_personal" : "prj_1",
    projectKind,
    memberships: role === null ? [] : [{ ...membership, role }],
    existingEdges: existing
      ? [{ id: "edge_1", ...memberEdge, invalidatedAt: null }]
      : [],
  });
}

function plan(role: ProjectRole | null, existing: boolean) {
  const result = reconcile(role, existing);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.code);
  return result.plan;
}

describe("planProjectMembershipReconcile (GA-I-02)", () => {
  it("upserts missing members for a standard project", () => {
    const result = plan("member", false);
    expect(result.invalidations).toEqual([]);
    expect(result.upserts).toEqual([{ op: "upsert", ...memberEdge }]);
  });
  it("invalidates edges when membership is removed", () => {
    const result = plan(null, true);
    expect(result.upserts).toEqual([]);
    expect(result.invalidations).toEqual([
      {
        op: "invalidate",
        edgeId: "edge_1",
        reason: "project_membership_removed",
      },
    ]);
  });
  it("refuses personal projects that still carry membership rows", () => {
    const result = reconcile("owner", false, "personal");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("personal_project");
  });
  it("upserts when an active edge role drifts", () => {
    const result = plan("admin", true);
    expect(result.invalidations).toEqual([]);
    expect(result.upserts[0]?.role).toBe("admin");
  });
});
