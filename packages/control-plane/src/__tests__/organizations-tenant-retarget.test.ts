import { randomBytes } from "node:crypto";
import { overlapCast } from "@opensesame/os-domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createControlPlane } from "../create-app.js";
import { orgAssertionSeams } from "../routes/org-assertion.js";
import { attachVerifiedExternalIdentity } from "../services/identity-link.js";

import {
  auth,
  listOrgs,
  provisional,
  seedOrg,
  testConfig,
} from "./organization-tenant-fixture.js";

describe("verified email retarget on tenant join", () => {
  const originalVerify = orgAssertionSeams.verifyOrgIdToken;

  afterEach(() => {
    vi.restoreAllMocks();
    orgAssertionSeams.verifyOrgIdToken = originalVerify;
  });

  it("does not grant the caller a membership when verified email retargets the identity", async () => {
    const { app, ctx } = createControlPlane({ config: testConfig() });
    const org = await seedOrg(app);
    await ctx.stores.orgFederation.emailDomains.claim({
      organizationId: String(org.id),
      domain: "acme.test",
      verificationToken: "tok-acme",
    });
    await ctx.stores.orgFederation.emailDomains.markVerified(
      "acme.test",
      ctx.clock(),
    );

    const victim = await provisional(app);
    const attachedVictim = await attachVerifiedExternalIdentity(
      ctx,
      String(victim.principalId),
      {
        kind: "oidc",
        issuer: "https://accounts.example.test",
        subject: "google-alice",
        correlationId: "seed-victim",
        emailNormalized: "alice@acme.test",
        emailVerified: true,
      },
    );
    expect(attachedVictim.ok).toBe(true);

    const now = ctx.clock();
    await ctx.stores.scim.users.create({
      id: `scim_${randomBytes(8).toString("hex")}`,
      organizationId: String(org.id),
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
    const caller = await provisional(app);
    const joined = await app.request("/v1/organizations/tenants/acme/join", {
      method: "POST",
      headers: {
        ...auth(String(caller.accessToken)),
        "content-type": "application/json",
      },
      body: JSON.stringify({ method: "sso", idToken: "verified-id-token" }),
    });
    expect(joined.status).toBe(409);
    const body = overlapCast(await joined.json());
    expect(body.error).toBe("identity_collision");
    expect(JSON.stringify(body)).not.toContain(String(victim.principalId));

    expect(
      await ctx.stores.organizationMemberships.find(
        String(org.id),
        String(caller.principalId),
      ),
    ).toBeUndefined();
    expect(
      await ctx.stores.organizationMemberships.find(
        String(org.id),
        String(victim.principalId),
      ),
    ).toMatchObject({ role: "owner" });

    const listed = await app.request("/v1/organizations", {
      headers: auth(String(caller.accessToken)),
    });
    const organizations = await listOrgs(listed);
    expect(Array.isArray(organizations)).toBe(true);
    expect(
      organizations.some((org: { slug?: string }) => org.slug === "acme"),
    ).toBe(false);
  });
});
