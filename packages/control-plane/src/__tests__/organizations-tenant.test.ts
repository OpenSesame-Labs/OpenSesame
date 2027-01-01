import { randomBytes } from "node:crypto";
import type { UpdateOrganizationRequest } from "@opensesame/contracts";
import { overlapCast } from "@opensesame/os-domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createControlPlane } from "../create-app.js";
import {
  OrgAssertionError,
  orgAssertionSeams,
} from "../routes/org-assertion.js";
import { attachVerifiedExternalIdentity } from "../services/identity-link.js";
import {
  auth,
  createOrg,
  listOrgs,
  operatorApprovals,
  provisional,
  seedOrg,
  testConfig,
  verified,
} from "./organization-tenant-fixture.js";

function update(
  app: ReturnType<typeof createControlPlane>["app"],
  token: string,
  id: string,
  body: UpdateOrganizationRequest,
) {
  return app.request(`/v1/organizations/${id}`, {
    method: "PATCH",
    headers: { ...auth(token), "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
function join(
  app: ReturnType<typeof createControlPlane>["app"],
  token: string,
  method: "sso" | "saml",
  idToken = "id-token",
  slug = "acme",
) {
  return app.request(`/v1/organizations/tenants/${slug}/join`, {
    method: "POST",
    headers: { ...auth(token), "content-type": "application/json" },
    body: JSON.stringify({ method, idToken }),
  });
}
const originalVerify = orgAssertionSeams.verifyOrgIdToken;

afterEach(() => {
  vi.restoreAllMocks();
  orgAssertionSeams.verifyOrgIdToken = originalVerify;
});

describe("organization tenant discovery and join", () => {
  it("refuses to claim an entityID another tenant holds in either column", async () => {
    const { app } = createControlPlane({ config: testConfig() });
    const acme = await seedOrg(app);
    const other = await verified(app, "tenant-other-owner");

    const sameAsSaml = await app.request("/v1/organizations", {
      method: "POST",
      headers: {
        ...auth(other.accessToken),
        "content-type": "application/json",
      },
      body: JSON.stringify({
        slug: "other",
        displayName: "Other",
        ssoIssuer: acme.samlIssuer,
      }),
    });
    expect(sameAsSaml.status).toBe(409);
    expect(overlapCast(await sameAsSaml.json()).error).toBe("issuer_taken");

    const created = await createOrg(app, other.accessToken, "other", "Other");
    expect(created.status).toBe(201);
    const org = overlapCast(await created.json());
    const patched = await update(app, other.accessToken, String(org.id), {
      ssoIssuer: acme.samlIssuer,
    });
    expect(patched.status).toBe(409);
    expect(overlapCast(await patched.json()).error).toBe("issuer_taken");
  });

  it("advertises SSO and SAML methods without authentication", async () => {
    const { app } = createControlPlane({ config: testConfig() });
    await seedOrg(app);

    const res = await app.request("/v1/organizations/tenants/acme");
    expect(res.status).toBe(200);
    expect(overlapCast(await res.json())).toEqual({
      slug: "acme",
      displayName: "Acme",
      state: "active",
      authMethods: [
        {
          kind: "sso",
          label: "SSO",
          issuer: "http://127.0.0.1:9090",
        },
        {
          kind: "saml",
          label: "SAML",
          issuer: "http://127.0.0.1:8080/realms/acme",
        },
      ],
    });
  });

  it("hides missing and suspended tenants", async () => {
    const { app, ctx } = createControlPlane({ config: testConfig() });
    const org = await seedOrg(app);
    expect(
      (await app.request("/v1/organizations/tenants/missing")).status,
    ).toBe(404);

    const stored = await ctx.stores.organizations.get(org.id);
    if (!stored) throw new Error("org missing");
    await ctx.stores.organizations.set(org.id, {
      ...stored,
      state: "suspended",
    });
    expect((await app.request("/v1/organizations/tenants/acme")).status).toBe(
      404,
    );
  });

  it("lets a provisional guest join after a verified org assertion", async () => {
    const { app } = createControlPlane({ config: testConfig() });
    await seedOrg(app);
    orgAssertionSeams.verifyOrgIdToken = vi.fn(async () => ({ sub: "user-1" }));

    const guest = await provisional(app);
    const joined = await join(app, guest.accessToken, "sso");
    expect(joined.status).toBe(201);
    const body = overlapCast(await joined.json());
    expect(body.slug).toBe("acme");
    expect(body.role).toBe("member");

    const listed = await app.request("/v1/organizations", {
      headers: auth(guest.accessToken),
    });
    expect(overlapCast(await listed.json()).organizations).toEqual(
      expect.arrayContaining([expect.objectContaining({ slug: "acme" })]),
    );
  });

  it("is idempotent when the guest is already a member", async () => {
    const { app } = createControlPlane({ config: testConfig() });
    await seedOrg(app);
    orgAssertionSeams.verifyOrgIdToken = vi.fn(async () => ({ sub: "user-1" }));
    const guest = await provisional(app);
    const first = await join(app, guest.accessToken, "saml");
    expect(first.status).toBe(201);
    const again = await join(app, guest.accessToken, "saml");
    expect(again.status).toBe(200);
    expect(overlapCast(await again.json()).role).toBe("member");
  });

  it("refuses an unconfigured method and a bad assertion", async () => {
    const { app } = createControlPlane({ config: testConfig() });
    const owner = await verified(app, "no-saml-owner");
    const created = await createOrg(app, owner.accessToken, "solo", "Solo");
    expect(created.status).toBe(201);
    const solo = overlapCast(await created.json());
    operatorApprovals.push(`${solo.id}|http://127.0.0.1:9090`);
    expect(
      (
        await update(app, owner.accessToken, String(solo.id), {
          ssoIssuer: "http://127.0.0.1:9090",
        })
      ).status,
    ).toBe(200);

    const guest = await provisional(app);
    const missing = await join(
      app,
      guest.accessToken,
      "saml",
      "id-token",
      "solo",
    );
    expect(missing.status).toBe(409);

    orgAssertionSeams.verifyOrgIdToken = vi.fn(async () => {
      throw new OrgAssertionError("invalid_token", "nope");
    });
    const bad = await join(app, guest.accessToken, "sso", "id-token", "solo");
    expect(bad.status).toBe(401);
  });

  it("lets an owner set and clear tenant issuers", async () => {
    const { app } = createControlPlane({ config: testConfig() });
    const owner = await verified(app, "patch-owner");
    const created = await createOrg(app, owner.accessToken, "patchy", "Patchy");
    const org = overlapCast(await created.json());

    operatorApprovals.push(`${org.id}|https://idp.example`);
    const patched = await update(app, owner.accessToken, String(org.id), {
      ssoIssuer: "https://idp.example",
    });
    expect(patched.status).toBe(200);
    expect(overlapCast(await patched.json()).ssoIssuer).toBe(
      "https://idp.example",
    );

    const tenant = await app.request("/v1/organizations/tenants/patchy");
    expect(overlapCast(await tenant.json()).authMethods).toEqual([
      { kind: "sso", label: "SSO", issuer: "https://idp.example" },
    ]);

    const cleared = await update(app, owner.accessToken, String(org.id), {
      ssoIssuer: null,
    });
    expect(overlapCast(await cleared.json()).ssoIssuer).toBeUndefined();
  });

  it("distinguishes native SAML from a brokering Keycloak, and advertises LDAP", async () => {
    const { app, ctx } = createControlPlane({ config: testConfig() });
    const org = await seedOrg(app);

    // Metadata configured: the method becomes native SAML, runs server-side,
    // and stops offering the browser an issuer to redirect to.
    const stored = await ctx.stores.organizations.get(org.id);
    if (!stored) throw new Error("org missing");
    await ctx.stores.organizations.set(org.id, {
      ...stored,
      samlMetadataUrl: "https://idp.example/metadata",
    });
    await ctx.stores.orgFederation.ldapConfigs.put({
      organizationId: org.id,
      url: "ldaps://dir.example",
      bindMode: "bind_template",
      bindTemplate: "uid={username},ou=people,dc=example,dc=com",
      subjectAttribute: "entryUUID",
      attributeMap: { email: "mail" },
      groupRoleMap: {},
    });

    const tenant = await app.request("/v1/organizations/tenants/acme");
    expect(overlapCast(await tenant.json()).authMethods).toEqual([
      { kind: "sso", label: "SSO", issuer: "http://127.0.0.1:9090" },
      { kind: "saml", label: "SAML", native: true },
      { kind: "ldap", label: "Directory" },
    ]);
  });

  it("refuses an issuer this deployment must not dereference", async () => {
    // Dev defaults keep loopback reachable for the local IdP; with them off,
    // the org surface must not become an SSRF gadget (T21).
    const { app, ctx } = createControlPlane({
      config: { ...testConfig(), allowDevDefaults: false },
    });
    // With dev defaults off, self-asserted identity links are refused, so the
    // owner is promoted through the principal repository directly.
    const owner = await provisional(app);
    const minted = await ctx.repos.principals.getById(owner.principalId);
    if (!minted) throw new Error("principal missing");
    const now = ctx.clock();
    await ctx.repos.principals.update(
      owner.principalId,
      {
        state: "active",
        assurance: "verified",
        verifiedAt: now,
        updatedAt: now,
      },
      minted.version,
    );
    const created = await createOrg(app, owner.accessToken, "fenced", "Fenced");
    expect(created.status).toBe(201);
    const org = overlapCast(await created.json());

    for (const patch of [
      { ssoIssuer: "http://169.254.169.254/latest/meta-data" },
      { samlIssuer: "http://127.0.0.1:9090" },
      { samlMetadataUrl: "http://metadata.google.internal/computeMetadata" },
    ]) {
      const res = await update(app, owner.accessToken, String(org.id), patch);
      expect(res.status).toBe(400);
      expect(overlapCast(await res.json()).error).toBe("unsafe_issuer");
    }

    // An operator-approved public issuer still lands.
    operatorApprovals.push(`${org.id}|https://idp.example`);
    const allowed = await update(app, owner.accessToken, String(org.id), {
      ssoIssuer: "https://idp.example",
    });
    expect(allowed.status).toBe(200);
  });

  it("refuses two SAML metadata sources at once and stores the surviving one", async () => {
    const { app } = createControlPlane({ config: testConfig() });
    const owner = await verified(app, "metadata-owner");
    const created = await createOrg(
      app,
      owner.accessToken,
      "metadata",
      "Metadata",
    );
    const org = overlapCast(await created.json());
    const patch = (body: UpdateOrganizationRequest) =>
      update(app, owner.accessToken, String(org.id), body);

    const both = await patch({
      samlMetadataUrl: "https://idp.example/metadata",
      samlMetadataXml: `<EntityDescriptor>${"x".repeat(64)}</EntityDescriptor>`,
    });
    expect(both.status).toBe(400);

    expect(
      (await patch({ samlMetadataUrl: "https://idp.example/metadata" })).status,
    ).toBe(200);
    // Swapping to inline XML must clear the URL, or a later fetch has two
    // answers to "which document describes this IdP".
    const swapped = await patch({
      samlMetadataUrl: null,
      samlMetadataXml: `<EntityDescriptor>${"x".repeat(64)}</EntityDescriptor>`,
    });
    expect(swapped.status).toBe(200);
    const body = overlapCast(await swapped.json());
    expect(body.samlMetadataUrl).toBeUndefined();
    expect(body.samlMetadataConfigured).toBe(true);

    const enabled = await patch({ provisioningEnabled: true });
    expect(overlapCast(await enabled.json()).provisioningEnabled).toBe(true);
  });

  it("rejects issuer URLs with credentials", async () => {
    const { app } = createControlPlane({ config: testConfig() });
    const owner = await verified(app, "bad-issuer");
    const created = await app.request("/v1/organizations", {
      method: "POST",
      headers: {
        ...auth(owner.accessToken),
        "content-type": "application/json",
      },
      body: JSON.stringify({
        slug: "nope",
        displayName: "Nope",
        ssoIssuer: "https://user:pass@idp.example",
      }),
    });
    expect(created.status).toBe(400);
  });
});

describe("verified email retarget on tenant join", () => {
  it("does not grant the caller a membership when verified email retargets the identity", async () => {
    const { app, ctx } = createControlPlane({ config: testConfig() });
    const { id: organizationId } = await seedOrg(app);
    const { emailDomains } = ctx.stores.orgFederation;
    await emailDomains.claim({
      organizationId,
      domain: "acme.test",
      verificationToken: "tok-acme",
    });
    await emailDomains.markVerified("acme.test", ctx.clock());

    const { principalId: victim } = await provisional(app);
    const attached = await attachVerifiedExternalIdentity(ctx, victim, {
      kind: "oidc",
      issuer: "https://accounts.example.test",
      subject: "google-alice",
      correlationId: "seed-victim",
      emailNormalized: "alice@acme.test",
      emailVerified: true,
    });
    expect(attached.ok).toBe(true);

    const now = ctx.clock();
    await ctx.stores.scim.users.create({
      id: `scim_${randomBytes(8).toString("hex")}`,
      organizationId,
      externalId: "idp-alice",
      userName: "alice@acme.test",
      active: true,
      raw: { "urn:opensesame:params:scim:2.0:role": "owner" },
      createdAt: now,
      updatedAt: now,
    });

    orgAssertionSeams.verifyOrgIdToken = vi.fn(async () => ({
      sub: "idp-alice",
      email: "alice@acme.test",
      emailVerified: true,
    }));
    const { accessToken, principalId: caller } = await provisional(app);
    const joined = await join(app, accessToken, "sso", "verified-id-token");
    expect(joined.status).toBe(409);
    const body = overlapCast(await joined.json());
    expect(body.error).toBe("identity_collision");
    expect(JSON.stringify(body)).not.toContain(victim);

    const membership = (id: string) =>
      ctx.stores.organizationMemberships.find(organizationId, id);
    expect(await membership(caller)).toBeUndefined();
    expect(await membership(victim)).toMatchObject({ role: "owner" });

    const listed = await app.request("/v1/organizations", {
      headers: auth(accessToken),
    });
    const organizations = await listOrgs(listed);
    expect(Array.isArray(organizations)).toBe(true);
    expect(organizations.some((org) => org.slug === "acme")).toBe(false);
  });
});
