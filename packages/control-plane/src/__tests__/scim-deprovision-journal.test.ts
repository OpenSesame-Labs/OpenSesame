import { createHash } from "node:crypto";
import type { Organization, ProvisionalSession } from "@opensesame/os-domain";
import { afterEach, expect, it, vi } from "vitest";
import { createControlPlane } from "../create-app.js";
import { saveProvisional } from "../repos/session-storage.js";
import { jitJoinOrganization } from "../routes/organization-membership.js";
import {
  SCIM_DEPROVISION_JOURNAL_ATTRIBUTE,
  deprovision,
  deprovisionJournal,
} from "../routes/scim-effects.js";
import { roleForGroupName } from "../routes/scim-groups.js";
import { deleteScimUser } from "../routes/scim-user-mutations.js";
import { attachVerifiedExternalIdentity } from "../services/identity-link.js";
import { mockHostWithdrawal } from "./host-withdrawal-test-helper.js";
import { gate as createGate } from "./interaction-clock-fixture.js";

afterEach(() => vi.restoreAllMocks());

async function fixture(createUser = true) {
  const { app, ctx } = createControlPlane();
  mockHostWithdrawal(ctx);
  const res = await app.request("/v1/principals/provisional", {
    method: "POST",
  });
  const session: { principalId: string; accessToken: string } =
    await res.json();
  const issuer = "https://journal-idp.example";
  const subject = "member-subject";
  const now = ctx.clock();
  const organization: Organization = {
    id: "org:journal",
    slug: "journal",
    displayName: "Journal",
    state: "active",
    createdBy: session.principalId,
    createdAt: now,
    updatedAt: now,
    ssoIssuer: issuer,
    provisioningEnabled: true,
  };
  ctx.config.organizationIssuerAllowlist = [`${organization.id}|${issuer}`];
  await ctx.stores.organizations.set(organization.id, organization);
  const membership = {
    organizationId: organization.id,
    principalId: session.principalId,
    role: "member" as const,
    createdAt: now,
    updatedAt: now,
  };
  await ctx.stores.organizationMemberships.upsert(membership);
  expect(
    (
      await attachVerifiedExternalIdentity(ctx, session.principalId, {
        kind: "oidc",
        issuer,
        subject,
        correlationId: "journal-test",
      })
    ).ok,
  ).toBe(true);
  if (createUser)
    await ctx.stores.scim.users.create({
      id: "journal-user",
      organizationId: organization.id,
      userName: subject,
      externalId: subject,
      active: true,
      raw: {},
      createdAt: now,
      updatedAt: now,
    });
  const token = "sct_journal-test";
  await ctx.stores.scim.tokens.mint(
    organization.id,
    createHash("sha256").update(token).digest("hex"),
  );
  const base = `/v1/organizations/${organization.id}/scim/v2/Users`;
  const headers = {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
  };
  const patch = (active: boolean) =>
    app.request(`${base}/journal-user`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({
        Operations: [{ op: "replace", path: "active", value: active }],
      }),
    });
  const del = () =>
    app.request(`${base}/journal-user`, { method: "DELETE", headers });
  const original = [...(await ctx.stores.provisionalSessions.values())].find(
    (item) => item.principalId === session.principalId,
  );
  if (!original) throw new Error("Expected provisional session");
  const newSession = async () => {
    const fresh: ProvisionalSession = {
      ...original,
      id: `${original.id}-fresh`,
      createdAt: ctx.clock(),
    };
    delete fresh.revokedAt;
    delete fresh.revocationCleanupPending;
    delete fresh.revocationCleanup;
    await saveProvisional(ctx.stores, fresh, "journal-fresh-token");
    return fresh;
  };
  return {
    app,
    ctx,
    organization,
    subject,
    session,
    membership,
    base,
    headers,
    patch,
    del,
    failRemoval: () =>
      vi
        .spyOn(ctx.stores.organizationMemberships, "removeIfIncarnation")
        .mockImplementationOnce(() => {
          throw new Error("injected storage failure");
        }),
    newSession,
    join: (correlationId: string, extra?: { role: "owner" }) =>
      jitJoinOrganization(ctx, {
        organization,
        principalId: session.principalId,
        subject,
        method: "oidc",
        correlationId,
        ...extra,
      }),
    versioned: () =>
      ctx.stores.organizationMemberships.findVersioned(
        organization.id,
        session.principalId,
      ),
    get: (path: string) =>
      app.request(path, {
        headers: { authorization: `Bearer ${session.accessToken}` },
      }),
    findMembership: () =>
      ctx.stores.organizationMemberships.find(
        organization.id,
        session.principalId,
      ),
    readUser: () =>
      ctx.stores.scim.users.getById(organization.id, "journal-user"),
  };
}

it("does not revoke a new membership or session on replay, but handles the next deactivation", async () => {
  const f = await fixture();
  expect((await f.del()).status).toBe(204);
  await f.ctx.stores.organizationMemberships.upsert(f.membership);
  const fresh = await f.newSession();
  expect((await f.del()).status).toBe(204);
  expect(await f.findMembership()).toBeDefined();
  expect(
    (await f.ctx.stores.provisionalSessions.get(fresh.id))?.revokedAt,
  ).toBeUndefined();
  expect((await f.patch(true)).status).toBe(200);
  expect((await f.patch(false)).status).toBe(200);
  expect(await f.findMembership()).toBeUndefined();
  expect(
    (await f.ctx.stores.provisionalSessions.get(fresh.id))?.revokedAt,
  ).toBeDefined();
});

it("resumes a failed deactivation before reactivation", async () => {
  const f = await fixture();
  const spy = f.failRemoval();
  expect((await f.del()).status).toBe(500);
  const pending = await f.readUser();
  expect(pending && deprovisionJournal(pending)?.targets[0]?.completed).toBe(
    false,
  );
  spy.mockRestore();
  expect((await f.patch(true)).status).toBe(200);
  expect(await f.findMembership()).toBeUndefined();
  expect((await f.readUser())?.active).toBe(true);
  expect((await f.get("/v1/organizations")).status).toBe(401);
});

it("does not resume a stale failed deactivation against a re-created membership", async () => {
  const f = await fixture();
  const spy = f.failRemoval();
  expect((await f.del()).status).toBe(500);
  spy.mockRestore();
  const pending = await f.versioned();
  if (!pending?.withdrawalId) throw new Error("Expected pending withdrawal");
  expect(
    await f.ctx.stores.organizationMemberships.removeIfIncarnation(
      f.organization.id,
      f.session.principalId,
      pending.incarnation,
      pending.withdrawalId,
    ),
  ).toBe(true);
  await f.ctx.stores.organizationMemberships.upsert(f.membership);
  const fresh = await f.newSession();
  expect((await f.del()).status).toBe(204);
  expect(await f.findMembership()).toBeDefined();
  expect(
    (await f.ctx.stores.provisionalSessions.get(fresh.id))?.revokedAt,
  ).toBeUndefined();
});

it("serializes a directory deactivation with a competing JIT join", async () => {
  const f = await fixture();
  await f.ctx.stores.organizationMemberships.remove(
    f.organization.id,
    f.session.principalId,
  );
  const original = f.ctx.repos.externalIdentities.findByTuple.bind(
    f.ctx.repos.externalIdentities,
  );
  const pause = createGate();
  let first = true;
  const spy = vi
    .spyOn(f.ctx.repos.externalIdentities, "findByTuple")
    .mockImplementation(async (input) => {
      if (first) {
        first = false;
        pause.arrive();
        await pause.released;
      }
      return original(input);
    });
  const removing = f.del();
  await pause.arrived;
  const joining = f.join("competing-join");
  pause.release();
  expect((await removing).status).toBe(204);
  expect(await joining).toMatchObject({ ok: false, error: "not_provisioned" });
  expect(await f.findMembership()).toBeUndefined();
  spy.mockRestore();
});

it("deprovisions an existing membership when an inactive user is created", async () => {
  const f = await fixture(false);
  const res = await f.app.request(f.base, {
    method: "POST",
    headers: f.headers,
    body: JSON.stringify({
      userName: f.subject,
      externalId: f.subject,
      active: false,
      [SCIM_DEPROVISION_JOURNAL_ATTRIBUTE]: { cycle: "injected", targets: [] },
    }),
  });
  expect(res.status).toBe(201);
  expect(
    (await res.json())[SCIM_DEPROVISION_JOURNAL_ATTRIBUTE],
  ).toBeUndefined();
  expect(await f.findMembership()).toBeUndefined();
});

it("reconciles a legacy inactive row without reactivating it", async () => {
  const f = await fixture();
  const user = await f.readUser();
  if (!user) throw new Error("Expected user");
  await f.ctx.stores.scim.users.update({ ...user, active: false });
  expect((await f.del()).status).toBe(204);
  expect(await f.findMembership()).toBeUndefined();
  expect((await f.readUser())?.active).toBe(false);
  expect((await f.get("/v1/principals/me")).status).toBe(401);
});

it("keeps the journal pending and refuses JIT admission during owner withdrawal", async () => {
  const f = await fixture();
  const current = await f.versioned();
  if (!current) throw new Error("Expected membership");
  const withdrawalId = "5d28036e-3169-42a7-9c0a-2f1a50941e2a";
  expect(
    await f.ctx.stores.organizationMemberships.beginWithdrawal(
      f.organization.id,
      f.session.principalId,
      current.incarnation,
      current.authorityRevision,
      {
        id: withdrawalId,
        kind: "remove",
        actorPrincipalId: f.session.principalId,
        actorType: "human",
        reason: "organization_owner_removed",
        correlationId: "test-withdrawal",
      },
    ),
  ).toBe(true);
  const joined = await f.join("withdrawing");
  expect(joined).toMatchObject({ ok: false, error: "membership_withdrawing" });
  expect((await f.del()).status).toBeGreaterThanOrEqual(500);
  const inactive = await f.readUser();
  expect(inactive && deprovisionJournal(inactive)?.targets[0]?.completed).toBe(
    false,
  );
  expect(
    await f.ctx.stores.organizationMemberships.clearWithdrawal(
      f.organization.id,
      f.session.principalId,
      current.incarnation,
      withdrawalId,
    ),
  ).toBe(true);
  expect((await f.del()).status).toBe(204);
  expect(await f.findMembership()).toBeUndefined();
});

it("uses the current SCIM role rather than an earlier role read by a sign-in", async () => {
  const f = await fixture();
  const result = await f.join("role-race", { role: "owner" });
  expect(result).toMatchObject({ ok: true, membership: { role: "member" } });
});

it("does not infer roles from directory group names", () => {
  for (const name of [
    "Owners",
    "acme-admins",
    "OpenSesame Members",
    "Engineering",
  ])
    expect(roleForGroupName(name)).toBeUndefined();
});

const SCIM_DEPROVISION_PRINCIPALS_ATTRIBUTE =
  "urn:opensesame:params:scim:2.0:deprovision-principals";

// A legacy marker becomes an incarnation journal with one target per
// principal. Each target is completed on its own, so an interrupted run keeps
// exactly the unfinished targets pending and a retry finishes only those.
it("preserves unprocessed legacy retry targets through a failure and completes them on retry", async () => {
  const { app, ctx } = createControlPlane();
  const owner = await (
    await app.request("/v1/principals/provisional", { method: "POST" })
  ).json();
  const [membership] = await ctx.stores.organizationMemberships.listByPrincipal(
    owner.principalId,
  );
  if (!membership) throw new Error("Fixture organization missing");
  const organization = await ctx.stores.organizations.get(
    membership.organizationId,
  );
  if (!organization) throw new Error("Fixture organization missing");
  const targets = Array.from(
    { length: 130 },
    (_, index) => `prn_legacy_${index}`,
  );
  const now = ctx.clock();
  const user = await ctx.stores.scim.users.create({
    id: "scim-user",
    organizationId: organization.id,
    userName: "legacy@example.test",
    active: false,
    raw: { [SCIM_DEPROVISION_PRINCIPALS_ATTRIBUTE]: targets },
    createdAt: now,
    updatedAt: now,
  });
  const readUser = async () => {
    const current = await ctx.stores.scim.users.getById(
      organization.id,
      user.id,
    );
    if (!current) throw new Error("User disappeared");
    return current;
  };
  let calls = 0;
  const revoked: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
    if (calls++ === 64) return new Response("down", { status: 503 });
    revoked.push(JSON.parse(String(init?.body)).principal_id);
    return new Response(null, { status: 204 });
  });

  await expect(
    deleteScimUser(ctx, organization, user.id, "test"),
  ).rejects.toThrow("Host session revocation is unavailable");
  const pending = await readUser();
  expect(pending.raw[SCIM_DEPROVISION_PRINCIPALS_ATTRIBUTE]).toBeUndefined();
  const journal = deprovisionJournal(pending);
  expect(journal?.targets.map((target) => target.principalId)).toEqual(targets);
  expect(
    journal?.targets
      .filter((target) => !target.completed)
      .map((target) => target.principalId),
  ).toEqual(targets.slice(64));

  await deprovision(ctx, organization, pending, "retry");
  const finished = await readUser();
  expect(
    deprovisionJournal(finished)?.targets.every((target) => target.completed),
  ).toBe(true);
  // Each principal reached Host exactly once: completed work is not redone.
  expect(revoked).toEqual(targets);
});
