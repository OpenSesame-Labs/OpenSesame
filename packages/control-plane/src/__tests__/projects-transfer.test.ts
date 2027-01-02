import { type JsonObject, overlapCast } from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  type App,
  provisional,
  createTestControlPlane as setup,
} from "./control-plane-fixture.js";
import { identified } from "./organization-tenant-fixture.js";

async function principal(app: App, subject: string | null = null) {
  const created = await provisional(app);
  const headers = {
    authorization: `Bearer ${created.accessToken}`,
    "content-type": "application/json",
  };
  if (subject) {
    const linked = await app.request("/v1/principals/link-identities", {
      method: "POST",
      headers: { ...headers, "idempotency-key": `verify-${subject}` },
      body: JSON.stringify({
        kind: "oidc",
        issuer: "https://mock.example",
        subject,
        assurance: "verified",
      }),
    });
    expect(linked.status).toBe(201);
  }
  const auth = { authorization: headers.authorization };
  return { id: z.string().parse(created.principalId), headers, auth };
}

function ensurePersonal(app: App, actor: Caller, key: string) {
  return app.request("/v1/projects/personal/ensure", {
    method: "POST",
    headers: { ...actor.headers, "idempotency-key": key },
    body: "{}",
  });
}

function create(app: App, actor: Caller, key: string, body: JsonObject) {
  return app.request("/v1/projects", {
    method: "POST",
    headers: { ...actor.headers, "idempotency-key": key },
    body: JSON.stringify(body),
  });
}

async function seeded(app: App) {
  const owner = await principal(app, "owner-sub");
  const peer = await principal(app, "peer-sub");
  const guest = await principal(app, null);
  const stranger = await principal(app, "stranger-sub");
  const made = await create(app, owner, "create-1", {
    displayName: "Team vault",
    slug: "team-vault",
  });
  expect(made.status).toBe(201);
  const project = String(overlapCast(await made.json()).id);
  for (const [who, role] of [
    [peer, "member"],
    [guest, "member"],
  ] as const) {
    const added = await app.request(`/v1/projects/${project}/members`, {
      method: "POST",
      headers: owner.headers,
      body: JSON.stringify({ principalId: who.id, role }),
    });
    expect(added.status).toBe(201);
  }
  return { owner, peer, guest, stranger, project };
}

type Caller = Awaited<ReturnType<typeof principal>>;

type Body =
  | { principalId: string; confirm: string }
  | { organizationId: string; confirm: string }
  | { confirm: string };

function transfer(app: App, project: string, who: Caller, body: Body) {
  return app.request(`/v1/projects/${project}/transfer`, {
    method: "POST",
    headers: who.headers,
    body: JSON.stringify(body),
  });
}

describe("POST /v1/projects/:id/transfer", () => {
  it("hands ownership to a registered member and keeps the old owner as admin", async () => {
    const { app } = setup();
    const s = await seeded(app);
    const res = await transfer(app, s.project, s.owner, {
      principalId: s.peer.id,
      confirm: "team-vault",
    });
    expect(res.status).toBe(200);
    const body = overlapCast(await res.json());
    expect(body.ownerPrincipalId).toBe(s.peer.id);
    expect(body.role).toBe("admin");

    const members = overlapCast(
      await (
        await app.request(`/v1/projects/${s.project}/members`, {
          headers: s.peer.headers,
        })
      ).json(),
    );
    const rows: { principalId: string; role: string }[] = overlapCast(
      members.members,
    );
    const roles = new Map(rows.map((row) => [row.principalId, row.role]));
    expect(roles.get(s.peer.id)).toBe("owner");
    expect(roles.get(s.owner.id)).toBe("admin");

    // The previous owner is no longer an owner, so cannot transfer again.
    const again = await transfer(app, s.project, s.owner, {
      principalId: s.peer.id,
      confirm: "team-vault",
    });
    expect(again.status).toBe(403);
  });

  it("refuses a wrong confirmation, a stranger, a guest and yourself", async () => {
    const { app } = setup();
    const s = await seeded(app);
    const refused = async (body: Body, status: number, error: string) => {
      const res = await transfer(app, s.project, s.owner, body);
      expect(res.status).toBe(status);
      expect(overlapCast(await res.json()).error).toBe(error);
    };
    await refused(
      { principalId: s.peer.id, confirm: "nope" },
      400,
      "confirmation_mismatch",
    );
    await refused(
      { principalId: s.stranger.id, confirm: "team-vault" },
      409,
      "target_not_member",
    );
    await refused(
      { principalId: s.guest.id, confirm: "team-vault" },
      409,
      "principal_inactive",
    );
    await refused(
      { principalId: s.owner.id, confirm: "team-vault" },
      409,
      "already_owner",
    );
    await refused({ confirm: "team-vault" }, 400, "validation_error");
  });

  it("is owner-only and 404 for a stranger", async () => {
    const { app } = setup();
    const s = await seeded(app);
    const asMember = await transfer(app, s.project, s.peer, {
      principalId: s.peer.id,
      confirm: "team-vault",
    });
    expect(asMember.status).toBe(403);
    const asStranger = await transfer(app, s.project, s.stranger, {
      principalId: s.stranger.id,
      confirm: "team-vault",
    });
    expect(asStranger.status).toBe(404);
  });

  it("never moves the personal project", async () => {
    const { app } = setup();
    const s = await seeded(app);
    const ensured = await ensurePersonal(app, s.owner, "personal-1");
    const personal = String(overlapCast(await ensured.json()).id);
    const res = await transfer(app, personal, s.owner, {
      principalId: s.peer.id,
      confirm: "personal",
    });
    expect(res.status).toBe(409);
    expect(overlapCast(await res.json()).error).toBe(
      "personal_project_immutable",
    );
  });

  it("moves a project under an organization the caller owns, and only that", async () => {
    const { app, ctx } = setup();
    const s = await seeded(app);
    const now = ctx.clock();
    const seedOrg = async (id: string, role: "owner" | "member") => {
      await ctx.stores.organizations.set(id, {
        id,
        slug: id,
        displayName: id,
        state: "active",
        createdBy: s.owner.id,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.stores.organizationMemberships.upsert({
        organizationId: id,
        principalId: s.owner.id,
        role,
        createdAt: now,
        updatedAt: now,
      });
    };
    await seedOrg("org_owned", "owner");
    await seedOrg("org_joined", "member");

    const missing = await transfer(app, s.project, s.owner, {
      organizationId: "org_missing",
      confirm: "team-vault",
    });
    expect(missing.status).toBe(404);

    const joined = await transfer(app, s.project, s.owner, {
      organizationId: "org_joined",
      confirm: "team-vault",
    });
    expect(joined.status).toBe(403);
    expect(overlapCast(await joined.json()).error).toBe("owner_required");

    const moved = await transfer(app, s.project, s.owner, {
      organizationId: "org_owned",
      confirm: "team-vault",
    });
    expect(moved.status).toBe(200);
    const body = overlapCast(await moved.json());
    expect(body.organizationId).toBe("org_owned");
    expect(body.role).toBe("owner");
    expect(body.ownerPrincipalId).toBe(s.owner.id);

    const again = await transfer(app, s.project, s.owner, {
      organizationId: "org_owned",
      confirm: "team-vault",
    });
    expect(again.status).toBe(409);
    expect(overlapCast(await again.json()).error).toBe(
      "already_in_organization",
    );
  });

  it("refuses both targets at once", async () => {
    const { app } = setup();
    const s = await seeded(app);
    const res = await app.request(`/v1/projects/${s.project}/transfer`, {
      method: "POST",
      headers: s.owner.headers,
      body: JSON.stringify({
        principalId: s.peer.id,
        organizationId: "org_owned",
        confirm: "team-vault",
      }),
    });
    expect(res.status).toBe(400);
  });
});

describe("project personal ensure and CRUD", () => {
  const demo = { slug: "demo-app", displayName: "Demo App" };

  it("ensures a personal project idempotently for provisional principals", async () => {
    const { app, ctx } = setup();
    const created = await principal(app);
    const first = await ensurePersonal(app, created, "personal-ensure-1");
    expect(first.status).toBe(201);
    const firstBody = identified.loose().parse(await first.json());
    expect(firstBody.slug).toBe("personal");
    expect(firstBody.state).toBe("active");
    expect(firstBody.sealedStoreTombName).toBe("personal");
    expect(firstBody.pagesVaultFolderId).toMatch(/^vault_folder_/);
    expect(firstBody.created).toBe(true);

    const second = await ensurePersonal(app, created, "personal-ensure-2");
    expect(second.status).toBe(200);
    const secondBody = overlapCast(await second.json());
    expect(secondBody.id).toBe(firstBody.id);
    expect(secondBody.created).toBe(false);

    const listed = await app.request("/v1/projects", { headers: created.auth });
    expect(listed.status).toBe(200);
    const listBody = z
      .object({ projects: z.array(identified) })
      .parse(await listed.json());
    expect(listBody.projects).toHaveLength(1);
    expect(listBody.projects[0]?.id).toBe(firstBody.id);

    const stored = await ctx.stores.projects.get(firstBody.id);
    expect(stored?.ownerPrincipalId).toBe(created.id);
  });

  it("lets provisional principals create a standard project without upgrading", async () => {
    const { app } = setup();
    const actor = await principal(app);
    const allowed = await create(app, actor, "proj-create-provisional", demo);
    expect(allowed.status).toBe(201);
    expect(await allowed.json()).toMatchObject({
      slug: "demo-app",
      displayName: "Demo App",
      kind: "standard",
      role: "owner",
    });
  });

  it("lets verified principals create, patch, list, and soft-delete projects", async () => {
    const { app } = setup();
    const actor = await principal(app, "proj-crud-user");
    const { auth, headers } = actor;
    const created = await create(app, actor, "proj-create-verified", {
      ...demo,
      sealedStoreTombName: "demo-tomb",
    });
    expect(created.status).toBe(201);
    const project = overlapCast(await created.json());
    expect(project.slug).toBe("demo-app");
    expect(project.sealedStoreTombName).toBe("demo-tomb");

    const path = `/v1/projects/${project.id}`;
    const patched = await app.request(path, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ displayName: "Demo App Renamed" }),
    });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({
      id: project.id,
      displayName: "Demo App Renamed",
    });

    const got = await app.request(path, { headers: auth });
    expect(got.status).toBe(200);

    const deleted = await app.request(path, {
      method: "DELETE",
      headers: auth,
    });
    expect(deleted.status).toBe(204);
  });

  it("refuses deleting the personal project", async () => {
    const { app } = setup();
    const actor = await principal(app, "proj-personal-delete");
    const ensured = await ensurePersonal(app, actor, "personal-ensure-delete");
    const personal = overlapCast(await ensured.json());
    const deleted = await app.request(`/v1/projects/${personal.id}`, {
      method: "DELETE",
      headers: actor.auth,
    });
    expect(deleted.status).toBe(409);
  });
});
