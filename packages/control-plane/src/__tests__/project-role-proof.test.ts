import { name } from "@gdp-ts/core";
import type {
  OrganizationRole,
  OrganizationState,
} from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import { actorId, organizationId, projectId } from "../lib/ids.js";
import {
  type OrgLiveness,
  activeOrgOwner,
  orgOwner,
} from "../proofs/org-owner.js";
import { projectAccess } from "../proofs/project-role.js";
import {
  deleteProject,
  grantMembership,
  leaveProject,
  revokeMembership,
  writeProject,
} from "../services/project-admin.js";
import { createAppStores } from "../state.js";
import { createTestControlPlane } from "./control-plane-fixture.js";
import { seedProject } from "./project-role-fixture.js";

function plane() {
  return createTestControlPlane().ctx;
}
const notFound = { ok: false, status: 404, error: "not_found" };
const MEMBERS = { own: "owner", adm: "admin", mem: "member" } as const;

describe("projectAccess verdicts", () => {
  it("earns exactly the proofs the role carries", async () => {
    const ctx = plane();
    await seedProject(ctx, "prj_roles", MEMBERS);
    const roles: string[] = [];
    for (const principal of ["own", "adm", "mem"]) {
      await name(
        actorId(principal),
        projectId("prj_roles"),
        async (actor, project) => {
          const verdict = await projectAccess(ctx, actor, project);
          if (!verdict.ok) throw new Error("expected access");
          roles.push(
            `${verdict.role}:${"admin" in verdict}:${"owner" in verdict}`,
          );
        },
      );
    }
    expect(roles).toEqual([
      "owner:true:true",
      "admin:true:false",
      "member:false:false",
    ]);
  });

  it("answers 404 for a stranger, a deleted project and an expired one", async () => {
    const ctx = plane();
    await seedProject(ctx, "prj_live", MEMBERS);
    await seedProject(ctx, "prj_gone", MEMBERS, { state: "deleted" });
    await seedProject(ctx, "prj_old", MEMBERS, {
      state: "provisional",
      expiresAt: new Date(ctx.clock().getTime() - 1000),
    });
    const cases = [
      ["stranger", "prj_live"],
      ["own", "prj_gone"],
      ["own", "prj_old"],
      ["own", "prj_missing"],
    ] as const;
    for (const [principal, id] of cases) {
      await name(actorId(principal), projectId(id), async (actor, project) => {
        const verdict = await projectAccess(ctx, actor, project);
        expect(verdict).toEqual(notFound);
      });
    }
  });

  it("resolves the creator of a temporary project as owner without a membership", async () => {
    const ctx = plane();
    await seedProject(
      ctx,
      "prj_tmp",
      {},
      { kind: "temporary", ownerPrincipalId: "own" },
    );
    await name(actorId("own"), projectId("prj_tmp"), async (actor, project) => {
      const verdict = await projectAccess(ctx, actor, project);
      expect(verdict.ok && verdict.role).toBe("owner");
    });
  });
});

describe("guarded project mutations", () => {
  it("writes, grants, revokes and leaves under the matching proof", async () => {
    const ctx = plane();
    const row = await seedProject(ctx, "prj_w", MEMBERS);
    await name(actorId("own"), projectId("prj_w"), async (actor, project) => {
      const verdict = await projectAccess(ctx, actor, project);
      if (!verdict.ok || verdict.role !== "owner") throw new Error("owner");
      await writeProject(ctx, project, verdict.admin, {
        ...row,
        displayName: "renamed",
      });
      expect((await ctx.stores.projects.get("prj_w"))?.displayName).toBe(
        "renamed",
      );
      const now = ctx.clock();
      await grantMembership(ctx, project, verdict.admin, {
        projectId: "prj_w",
        principalId: "new",
        role: "member",
        createdAt: now,
        updatedAt: now,
      });
      ctx.stores.activeProjects.set("new", "prj_w");
      await revokeMembership(ctx, project, verdict.admin, "new");
      expect(
        await ctx.stores.projectMemberships.find("prj_w", "new"),
      ).toBeUndefined();
      expect(ctx.stores.activeProjects.get("new")).toBeUndefined();
      await deleteProject(ctx, project, verdict.owner, row);
      expect((await ctx.stores.projects.get("prj_w"))?.state).toBe("deleted");
      expect(
        await ctx.stores.projectMemberships.listByProject("prj_w"),
      ).toEqual([]);
    });
  });

  it("lets a plain member leave, but only as themselves", async () => {
    const ctx = plane();
    await seedProject(ctx, "prj_l", MEMBERS);
    await name(actorId("mem"), projectId("prj_l"), async (actor, project) => {
      const verdict = await projectAccess(ctx, actor, project);
      if (!verdict.ok) throw new Error("member");
      await leaveProject(ctx, actor, project, verdict.member);
      expect(
        await ctx.stores.projectMemberships.find("prj_l", "mem"),
      ).toBeUndefined();
      expect(
        await ctx.stores.projectMemberships.find("prj_l", "adm"),
      ).toBeDefined();
    });
  });

  it("refuses an admin proof that would rewrite an owner, and a row of another project", async () => {
    const ctx = plane();
    const row = await seedProject(ctx, "prj_g", MEMBERS);
    const other = await seedProject(ctx, "prj_h", MEMBERS);
    await name(actorId("adm"), projectId("prj_g"), async (actor, project) => {
      const verdict = await projectAccess(ctx, actor, project);
      if (!verdict.ok || verdict.role !== "admin") throw new Error("admin");
      const now = ctx.clock();
      await expect(
        grantMembership(ctx, project, verdict.admin, {
          projectId: "prj_g",
          principalId: "own",
          role: "member",
          createdAt: now,
          updatedAt: now,
        }),
      ).rejects.toThrow("only an owner");
      await expect(
        revokeMembership(ctx, project, verdict.admin, "own"),
      ).rejects.toThrow("only an owner");
      await expect(
        writeProject(ctx, project, verdict.admin, other),
      ).rejects.toThrow("different project");
      expect(
        await ctx.stores.projectMemberships.find("prj_g", "own"),
      ).toBeDefined();
      expect((await ctx.stores.projects.get("prj_g"))?.displayName).toBe(
        row.displayName,
      );
    });
  });
});

const NOW = new Date("2026-01-01T00:00:00Z");

async function ownerStores(
  state: OrganizationState,
  role: OrganizationRole | undefined,
) {
  const stores = createAppStores();
  await stores.organizations.set("org:a", {
    id: "org:a",
    slug: "a",
    displayName: "A",
    state,
    createdBy: "prn_creator",
    createdAt: NOW,
    updatedAt: NOW,
  });
  if (role) {
    await stores.organizationMemberships.upsert({
      organizationId: "org:a",
      principalId: "prn_1",
      role,
      createdAt: NOW,
      updatedAt: NOW,
    });
  }
  return stores;
}

async function verdictFor(
  state: OrganizationState,
  role: OrganizationRole | undefined,
  liveness: OrgLiveness,
) {
  const stores = await ownerStores(state, role);
  return name(actorId("prn_1"), organizationId("org:a"), async (actor, org) => {
    const verdict = await orgOwner(stores, actor, org, liveness);
    if (!verdict.ok) return verdict;
    return { ok: true as const, kind: verdict.proof.kind };
  });
}

/**
 * Recovery surfaces can reach a non-deleted organization; membership and
 * provisioning administration require it to be active (ADR 0178).
 */
const MATRIX: ReadonlyArray<[OrganizationState, Record<OrgLiveness, boolean>]> =
  [
    ["active", { not_deleted: true, active: true }],
    ["provisional", { not_deleted: true, active: false }],
    ["suspended", { not_deleted: true, active: false }],
    ["deleted", { not_deleted: false, active: false }],
  ];

describe("orgOwner proof", () => {
  for (const [state, expected] of MATRIX) {
    it(`checks ${state} organizations when minting active-owner proof`, async () => {
      const stores = await ownerStores(state, "owner");
      await name(
        actorId("prn_1"),
        organizationId("org:a"),
        async (actor, org) => {
          const verdict = await activeOrgOwner(stores, actor, org);
          expect(verdict.ok).toBe(expected.active);
          if (verdict.ok) expect(verdict.proof.kind).toBe("ActiveOrgOwner");
        },
      );
    });
    for (const liveness of ["not_deleted", "active"] as const) {
      it(`an owner of a ${state} organization is ${
        expected[liveness] ? "proven" : "refused 404"
      } under '${liveness}'`, async () => {
        const verdict = await verdictFor(state, "owner", liveness);
        if (expected[liveness]) {
          expect(verdict.ok).toBe(true);
          if (verdict.ok) expect(verdict.kind).toBe("OrgOwner");
        } else {
          expect(verdict).toEqual(notFound);
        }
      });
    }
  }

  it("answers 403 owner_required for a member who is not an owner", async () => {
    for (const role of ["admin", "member"] as const) {
      expect(await verdictFor("active", role, "not_deleted")).toEqual({
        ok: false,
        status: 403,
        error: "owner_required",
      });
    }
  });

  it("answers 404, never 403, for someone with no membership", async () => {
    expect(await verdictFor("active", undefined, "not_deleted")).toEqual(
      notFound,
    );
  });

  it("answers 404 for an organization that does not exist", async () => {
    const stores = createAppStores();
    await name(
      actorId("prn_1"),
      organizationId("org:missing"),
      async (actor, org) => {
        expect(await orgOwner(stores, actor, org, "active")).toEqual(notFound);
      },
    );
  });
});
