import {
  SCIM_USER_RAW_MAX_BYTES,
  createMemoryScimStores,
} from "@opensesame/database";
import type { JsonValue } from "@opensesame/os-domain";
import { expect, it, vi } from "vitest";
import { createControlPlane } from "../create-app.js";
import { consumeScimMutation } from "../routes/scim-rate-limit.js";

type GroupPatch = {
  displayName?: string;
  Operations?: Array<{
    op: string;
    path: string;
    value: Array<{ value: string }>;
  }>;
};

async function ownerOrganization(plane: ReturnType<typeof createControlPlane>) {
  const owner = await (
    await plane.app.request("/v1/principals/provisional", { method: "POST" })
  ).json();
  const [membership] =
    await plane.ctx.stores.organizationMemberships.listByPrincipal(
      owner.principalId,
    );
  if (!membership) throw new Error("Fixture organization missing");
  const id = membership.organizationId;
  return { owner, id };
}
async function fixture(userLimit = 200) {
  const plane = createControlPlane({
    scimStores: createMemoryScimStores(
      { perOrganization: userLimit, perDeployment: 300 },
      { perOrganization: 2, perDeployment: 3 },
    ),
  });
  const { owner, id } = await ownerOrganization(plane);
  const minted = await plane.app.request(
    `/v1/organizations/${id}/scim/tokens`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${owner.accessToken}` },
    },
  );
  expect(minted.status).toBe(201);
  const { token } = await minted.json();
  const headers = {
    authorization: `Bearer ${token}`,
    "content-type": "application/scim+json",
  };
  const users = `/v1/organizations/${id}/scim/v2/Users`;
  return { ...plane, id, headers, users };
}

it("rejects oversized user attributes without creating a row", async () => {
  const f = await fixture();
  const response = await f.app.request(f.users, {
    method: "POST",
    headers: f.headers,
    body: JSON.stringify({
      userName: "large@example.test",
      extension: "x".repeat(SCIM_USER_RAW_MAX_BYTES),
    }),
  });
  expect(response.status).toBe(413);
  expect(response.headers.get("content-type")).toContain(
    "application/scim+json",
  );
  expect(
    await f.ctx.stores.scim.users.findByUserName(f.id, "large@example.test"),
  ).toBeNull();

  let nested: JsonValue = "leaf";
  for (let i = 0; i < 40; i += 1) nested = { nested };
  const deep = await f.app.request(f.users, {
    method: "POST",
    headers: f.headers,
    body: JSON.stringify({ userName: "deep@example.test", nested }),
  });
  expect(deep.status).toBe(413);
  expect(
    await f.ctx.stores.scim.users.findByUserName(f.id, "deep@example.test"),
  ).toBeNull();
});

it("rejects concurrent creates above the store quota with a SCIM error", async () => {
  const f = await fixture(2);
  const responses = await Promise.all(
    Array.from({ length: 4 }, (_, i) =>
      f.app.request(f.users, {
        method: "POST",
        headers: f.headers,
        body: JSON.stringify({ userName: `user-${i}@example.test` }),
      }),
    ),
  );
  expect(responses.map((response) => response.status).sort()).toEqual([
    201, 201, 409, 409,
  ]);
  const rejected = responses.find((response) => response.status === 409);
  if (!rejected) throw new Error("Expected quota refusal");
  expect((await rejected.json()).schemas).toEqual([
    "urn:ietf:params:scim:api:messages:2.0:Error",
  ]);
  expect(await f.ctx.stores.scim.users.countByOrganization(f.id)).toBe(2);
});

it("enforces atomic tenant and deployment mutation windows", async () => {
  let now = Date.now();
  const { ctx } = createControlPlane({ clock: () => new Date(now) });
  const limits = { tenant: 2, deployment: 3, windowMs: 60_000 };
  const admitted = await Promise.all(
    Array.from({ length: 4 }, () => consumeScimMutation(ctx, "one", limits)),
  );
  expect(admitted.filter(Boolean)).toHaveLength(2);
  expect(await consumeScimMutation(ctx, "two", limits)).toBe(true);
  expect(await consumeScimMutation(ctx, "two", limits)).toBe(false);
  now += 60_001;
  expect(await consumeScimMutation(ctx, "one", limits)).toBe(true);
  expect(await consumeScimMutation(ctx, "three", limits, 3)).toBe(false);
  expect(await consumeScimMutation(ctx, "three", limits)).toBe(true);
});

it("returns a retryable error for mutations when the tenant budget is exhausted", async () => {
  const f = await fixture();
  const rates = f.ctx.stores.scimMutationRates;
  if (!(rates instanceof Map)) throw new Error("Expected local security map");
  rates.set(`directory:tenant:${f.id}`, {
    count: 600,
    expiresAt: new Date(Date.now() + 60_000),
  });
  const response = await f.app.request(f.users, {
    method: "POST",
    headers: f.headers,
    body: JSON.stringify({ userName: "blocked@example.test" }),
  });
  expect(response.status).toBe(429);
  expect(response.headers.get("retry-after")).toBe("60");
  expect((await f.app.request(f.users, { headers: f.headers })).status).toBe(
    200,
  );
  expect(
    await f.ctx.stores.scim.users.findByUserName(f.id, "blocked@example.test"),
  ).toBeNull();
});

it("bounds subject history without preventing a standalone deactivation", async () => {
  const f = await fixture();
  const created = await f.app.request(f.users, {
    method: "POST",
    headers: f.headers,
    body: JSON.stringify({ userName: "subject-0@example.test" }),
  });
  expect(created.status).toBe(201);
  const row = await created.json();
  const patch = (path: string, value: string | boolean) =>
    f.app.request(`${f.users}/${row.id}`, {
      method: "PATCH",
      headers: f.headers,
      body: JSON.stringify({ Operations: [{ op: "replace", path, value }] }),
    });
  for (let i = 1; i < 64; i += 1)
    expect((await patch("userName", `subject-${i}@example.test`)).status).toBe(
      200,
    );
  expect((await patch("userName", "over-limit@example.test")).status).toBe(409);
  expect((await patch("active", false)).status).toBe(200);
  expect((await f.ctx.stores.scim.users.getById(f.id, row.id))?.active).toBe(
    false,
  );
});

it("refuses excessive group mutations and keeps an existing group updateable at capacity", async () => {
  const f = await fixture();
  const group = (id: string, body: GroupPatch) =>
    f.app.request(`/v1/organizations/${f.id}/scim/v2/Groups/${id}`, {
      method: "PATCH",
      headers: f.headers,
      body: JSON.stringify(body),
    });
  expect((await group("one", {})).status).toBe(200);
  expect((await group("two", {})).status).toBe(200);
  expect((await group("three", {})).status).toBe(409);
  expect((await group("one", { displayName: "renamed" })).status).toBe(200);
  const excessive = await group("one", {
    Operations: [
      {
        op: "add",
        path: "members",
        value: Array.from({ length: 101 }, (_, i) => ({ value: `user-${i}` })),
      },
    ],
  });
  expect(excessive.status).toBe(400);
  expect((await excessive.json()).scimType).toBe("tooMany");
  expect(
    (await f.ctx.stores.scim.groups.getById(f.id, "one"))?.memberIds,
  ).toEqual([]);
});

async function adminFixture() {
  const plane = createControlPlane({
    scimStores: createMemoryScimStores(undefined, undefined, {
      tokensPerOrganization: 2,
      tokensPerDeployment: 4,
      mappingsPerOrganization: 2,
      mappingsPerDeployment: 4,
    }),
  });
  const { owner, id } = await ownerOrganization(plane);
  const headers = {
    authorization: `Bearer ${owner.accessToken}`,
    "content-type": "application/json",
  };
  const request = (
    path: string,
    method: string,
    body?: { role: "owner" | "admin" | "member" },
  ) => {
    const init: RequestInit = { method, headers };
    if (body) init.body = JSON.stringify(body);
    return plane.app.request(`/v1/organizations/${id}/scim${path}`, init);
  };
  return { ...plane, id, request };
}

it("bounds token records but still permits revocation, rotation and purging revoked history", async () => {
  const f = await adminFixture();
  const oneResponse = await f.request("/tokens", "POST");
  const twoResponse = await f.request("/tokens", "POST");
  expect(oneResponse.status).toBe(201);
  expect(twoResponse.status).toBe(201);
  const one = await oneResponse.json();
  const two = await twoResponse.json();
  expect((await f.request("/tokens", "POST")).status).toBe(409);
  expect((await f.request(`/tokens/${one.id}/record`, "DELETE")).status).toBe(
    409,
  );
  expect((await f.request(`/tokens/${one.id}`, "DELETE")).status).toBe(204);
  const rotated = await f.request("/tokens", "POST");
  expect(rotated.status).toBe(201);
  const page = await (
    await f.request("/tokens?startIndex=2&count=1", "GET")
  ).json();
  expect(page.totalResults).toBe(2);
  expect(page.itemsPerPage).toBe(1);
  expect(page.tokens).toHaveLength(1);
  const listing = await (await f.request("/tokens", "GET")).json();
  expect(listing.tokens.map((row: { id: string }) => row.id)).toContain(two.id);
  expect(JSON.stringify(listing)).not.toContain(two.token);
  expect((await f.request(`/tokens/${two.id}`, "DELETE")).status).toBe(204);
  expect((await f.request(`/tokens/${two.id}/record`, "DELETE")).status).toBe(
    204,
  );
  expect((await f.request(`/tokens/${two.id}/record`, "DELETE")).status).toBe(
    409,
  );
});

it("requires explicit pages for legacy over-cap listings instead of hiding records", async () => {
  const f = await adminFixture();
  vi.spyOn(f.ctx.stores.scim.tokens, "count").mockResolvedValue(101);
  const defaultPage = await f.request("/tokens", "GET");
  expect(defaultPage.status).toBe(409);
  expect(await defaultPage.json()).toMatchObject({
    error: "pagination_required",
    totalResults: 101,
  });
  const explicit = await f.request("/tokens?startIndex=101&count=1", "GET");
  expect(explicit.status).toBe(200);
  expect(await explicit.json()).toMatchObject({
    totalResults: 101,
    startIndex: 101,
    tokens: [],
  });
  expect((await f.request("/tokens?count=-1", "GET")).status).toBe(400);
  vi.spyOn(f.ctx.stores.scim.mappings, "count").mockResolvedValue(101);
  expect((await f.request("/mappings", "GET")).status).toBe(409);
  const mappings = await f.request("/mappings?startIndex=101&count=1", "GET");
  expect(mappings.status).toBe(200);
  expect(await mappings.json()).toMatchObject({
    totalResults: 101,
    startIndex: 101,
    mappings: [],
  });
});

it("bounds mappings, protects non-neutral roles and allows capacity to be reclaimed", async () => {
  const f = await adminFixture();
  async function put(
    name: string,
    role: "admin" | "member" | "owner",
    status: number,
  ) {
    expect((await f.request(`/mappings/${name}`, "PUT", { role })).status).toBe(
      status,
    );
  }
  await put("one", "owner", 200);
  await put("two", "member", 200);
  await put("three", "admin", 409);
  expect((await f.request("/mappings/one", "DELETE")).status).toBe(409);
  await put("one", "member", 200);
  expect((await f.request("/mappings/one", "DELETE")).status).toBe(204);
  await put("three", "admin", 200);
  const page = await (
    await f.request("/mappings?startIndex=2&count=1", "GET")
  ).json();
  expect(page.totalResults).toBe(2);
  expect(page.mappings).toHaveLength(1);
  const events = await f.ctx.repos.auditEvents.list({ limit: 100 });
  expect(
    events.some(
      (event) => event.eventType === "organization.scim_mapping_removed",
    ),
  ).toBe(true);
});
