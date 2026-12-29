import { randomUUID } from "node:crypto";
import type { Organization } from "@opensesame/os-domain";
import { withTestResources } from "@opensesame/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EventSealError, createEventSealer } from "../src/event-seal.js";
import { createPostgresOrgFederationStores } from "../src/org-federation-store.js";
import { createPostgresOrganizationStores } from "../src/repos/postgres.js";
import { sealLegacySecrets } from "../src/repos/sealed-secrets-sweep.js";
import { orgLdapConfig, organizations } from "../src/schema/index.js";
import { sealSecretText } from "../src/secret-seal.js";
import { makePrincipal } from "./factories.js";
import { type PgTestContext, createPgOwner } from "./pg-harness-full.js";

function databaseOwner() {
  const owner = createPgOwner();
  afterAll(() => owner.close());
  return owner;
}

// The legacy sweep scans both tables. Keep the two sets of test rows isolated.
const pgOwner = databaseOwner();
const ldapOwner = databaseOwner();
let ctx: PgTestContext;
const sealer = createEventSealer("organization sealing fixture");

function tenant(id: string, createdBy: string): Organization {
  const now = new Date();
  return {
    id,
    slug: id,
    displayName: id,
    state: "active",
    createdBy,
    createdAt: now,
    updatedAt: now,
  };
}

function sealedOrganizations() {
  return createPostgresOrganizationStores(ctx.db, sealer).organizations;
}

async function organization(): Promise<Organization> {
  const owner = await ctx.repos.principals.create(makePrincipal());
  const id = `org_${randomUUID()}`;
  return {
    ...tenant(id, owner.id),
    displayName: "Customer fixture",
    ssoIssuer: `https://${id}.example`,
    ssoClientSecret: "sso secret fixture",
  };
}

async function storedSecret(id: string): Promise<string> {
  const [row] = await ctx.db
    .select()
    .from(organizations)
    .where(eq(organizations.id, id));
  if (!row?.ssoClientSecret) throw new Error("missing fixture secret");
  return row.ssoClientSecret;
}

describe("organization SSO credential envelopes", () => {
  beforeAll(async () => {
    ctx = await pgOwner.acquire();
  }, 60_000);

  it("encrypts at rest and opens through every organization lookup", async () => {
    const store = sealedOrganizations();
    const org = await organization();
    await store.set(org.id, org);
    const secret = await storedSecret(org.id);
    expect(secret).toContain("osev2.");
    expect(secret).not.toContain(org.ssoClientSecret);
    expect(await store.get(org.id)).toEqual(org);
    expect(await store.getBySlug(org.slug)).toEqual(org);
    expect(await store.findByIssuer(`${org.ssoIssuer}/`)).toEqual(org);
    expect(await store.listByCreator(org.createdBy)).toEqual([org]);
  });

  it("rejects copied ciphertext from a different customer or purpose", async () => {
    const store = sealedOrganizations();
    const first = await organization();
    const second = await organization();
    await store.set(first.id, first);
    await store.set(second.id, second);
    const firstSecret = await storedSecret(first.id);
    await ctx.db
      .update(organizations)
      .set({ ssoClientSecret: firstSecret })
      .where(eq(organizations.id, second.id));
    await expect(store.get(second.id)).rejects.toBeInstanceOf(EventSealError);
    const otherPurpose = sealSecretText(
      sealer,
      "org_ldap_config.service_bind_secret",
      second.id,
      "ldap fixture",
    );
    await ctx.db
      .update(organizations)
      .set({ ssoClientSecret: otherPurpose })
      .where(eq(organizations.id, second.id));
    await expect(store.getBySlug(second.slug)).rejects.toBeInstanceOf(
      EventSealError,
    );
    const wrongKey = createPostgresOrganizationStores(
      ctx.db,
      createEventSealer("wrong fixture key"),
    ).organizations;
    await expect(wrongKey.get(first.id)).rejects.toBeInstanceOf(EventSealError);
    await store.set(second.id, second);
  });

  it("requires explicit legacy migration and preserves removed credential behavior", async () => {
    const legacy = createPostgresOrganizationStores(ctx.db).organizations;
    const store = sealedOrganizations();
    const org = await organization();
    await legacy.set(org.id, org);
    expect(await storedSecret(org.id)).toBe(org.ssoClientSecret);
    await expect(store.get(org.id)).rejects.toBeInstanceOf(EventSealError);
    await sealLegacySecrets(ctx.db, sealer);
    expect(await store.get(org.id)).toEqual(org);
    await store.set(org.id, org);
    expect(await storedSecret(org.id)).toContain("osev2.");
    const { ssoClientSecret: _secret, ...withoutSecret } = org;
    await store.set(org.id, withoutSecret);
    expect((await store.get(org.id))?.ssoClientSecret).toBeUndefined();
  });
});

it("seals LDAP credentials and rejects transplantation between organizations", async () => {
  await withTestResources(async (scope) => {
    scope.use(ldapOwner);
    const ctx = await ldapOwner.acquire();
    const principal = await ctx.repos.principals.create(makePrincipal());
    const store = createPostgresOrganizationStores(ctx.db).organizations;
    const stores = createPostgresOrgFederationStores(
      ctx.db,
      createEventSealer("ldap-test-key"),
    );
    for (const id of ["tenant-a", "tenant-b"]) {
      await store.set(id, tenant(id, principal.id));
      await stores.ldapConfigs.put({
        organizationId: id,
        url: "ldaps://directory.example",
        bindMode: "search_bind",
        serviceBindSecret: "svc-secret",
        subjectAttribute: "uid",
        attributeMap: {},
        groupRoleMap: {},
      });
    }
    expect((await stores.ldapConfigs.get("tenant-a"))?.serviceBindSecret).toBe(
      "svc-secret",
    );
    expect(
      (await stores.ldapConfigs.list()).map((row) => row.serviceBindSecret),
    ).toEqual(["svc-secret", "svc-secret"]);
    const [raw] = await ctx.db
      .select()
      .from(orgLdapConfig)
      .where(eq(orgLdapConfig.organizationId, "tenant-a"));
    expect(raw?.serviceBindSecret).not.toContain("svc-secret");
    expect(raw?.serviceBindSecret).toContain("osev2.");
    await ctx.db
      .update(orgLdapConfig)
      .set({ serviceBindSecret: raw?.serviceBindSecret })
      .where(eq(orgLdapConfig.organizationId, "tenant-b"));
    await expect(stores.ldapConfigs.get("tenant-b")).rejects.toThrow(
      "could not be opened",
    );
  });
}, 60_000);
