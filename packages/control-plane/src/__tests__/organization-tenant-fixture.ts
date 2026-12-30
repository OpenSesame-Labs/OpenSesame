import { expect, vi } from "vitest";
import { z } from "zod";
import type { createControlPlane } from "../create-app.js";

type App = ReturnType<typeof createControlPlane>["app"];

export const operatorApprovals: string[] = [];

export function baseTestConfig() {
  return {
    port: 0,
    publicUrl: "http://127.0.0.1:8788",
    issuer: "http://127.0.0.1:8788",
  } as const;
}

export function testConfig() {
  return {
    ...baseTestConfig(),
    organizationIssuerAllowlist: operatorApprovals,
  };
}

export async function provisional(app: App) {
  const res = await app.request("/v1/principals/provisional", {
    method: "POST",
  });
  expect(res.status).toBe(201);
  return z
    .object({
      principalId: z.string(),
      sessionId: z.string(),
      accessToken: z.string(),
    })
    .parse(await res.json());
}

export async function verified(app: App, subject: string) {
  const created = await provisional(app);
  const linked = await app.request("/v1/principals/link-identities", {
    method: "POST",
    headers: {
      authorization: `Bearer ${created.accessToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      kind: "oidc",
      issuer: "https://mock.example",
      subject,
      assurance: "verified",
    }),
  });
  expect(linked.status).toBe(201);
  return created;
}

export function auth(token: string) {
  return { authorization: `Bearer ${token}` };
}

export function createOrg(
  app: App,
  token: string,
  slug: string,
  displayName = `Org ${slug}`,
) {
  return app.request("/v1/organizations", {
    method: "POST",
    headers: { ...auth(token), "content-type": "application/json" },
    body: JSON.stringify({ slug, displayName }),
  });
}

export const identified = z.object({ id: z.string() });
export const activeProject = z.object({
  project: identified.extend({ kind: z.string() }),
  isFallback: z.boolean(),
});
const organization = identified.extend({ slug: z.string() });
export async function readOrg(response: Response) {
  return organization.parse(await response.json());
}
export async function listOrgs(response: Response) {
  return z
    .object({ organizations: z.array(organization) })
    .parse(await response.json()).organizations;
}
export async function seedOrg(app: App) {
  const owner = await verified(app, "tenant-owner");
  const created = await createOrg(app, owner.accessToken, "acme", "Acme");
  expect(created.status).toBe(201);
  const org = await readOrg(created);
  operatorApprovals.push(
    `${org.id}|http://127.0.0.1:9090`,
    `${org.id}|http://127.0.0.1:8080/realms/acme`,
    `${org.id}|https://idp.example`,
  );
  const configured = await app.request(`/v1/organizations/${org.id}`, {
    method: "PATCH",
    headers: {
      ...auth(owner.accessToken),
      "content-type": "application/json",
    },
    body: JSON.stringify({
      ssoIssuer: "http://127.0.0.1:9090",
      samlIssuer: "http://127.0.0.1:8080/realms/acme",
    }),
  });
  expect(configured.status).toBe(200);
  return organization
    .extend({ samlIssuer: z.string() })
    .parse(await configured.json());
}

export function mockHostFetch(impl: () => Promise<Response>) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(impl);
}
