import { isString, overlapCast } from "@opensesame/os-domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createControlPlane } from "../create-app.js";
import { ldapIssuer } from "../interactions/ldap.js";
import { attachVerifiedExternalIdentity } from "../services/identity-link.js";
import { mockHostWithdrawal } from "./host-withdrawal-test-helper.js";
import {
  type App,
  auth,
  json,
  mintScimToken,
  patchScim,
  provisionUser,
  provisional,
  usersPath,
  verified,
} from "./scim-test-helpers.js";

/**
 * SCIM deprovision must see identities admitted by this organization's
 * directory, not only those stored under ssoIssuer or samlIssuer.
 */

const SAML_ENTITY = "https://idp.example/metadata";
const SAML_METADATA = `<EntityDescriptor entityID="${SAML_ENTITY}"><IDPSSODescriptor><KeyDescriptor use="signing"><KeyInfo><X509Data><X509Certificate>MIIB</X509Certificate></X509Data></KeyInfo></KeyDescriptor></IDPSSODescriptor></EntityDescriptor>`;
afterEach(() => vi.restoreAllMocks());

function plane() {
  const result = createControlPlane({
    config: {
      port: 0,
      publicUrl: "http://127.0.0.1:8788",
      issuer: "http://127.0.0.1:8788",
    },
  });
  mockHostWithdrawal(result.ctx);
  return result;
}

async function createOrg(
  app: App,
  ctx: ReturnType<typeof createControlPlane>["ctx"],
  ownerToken: string,
) {
  const created = await app.request("/v1/organizations", {
    method: "POST",
    headers: json(ownerToken),
    body: JSON.stringify({
      slug: "dir-org",
      displayName: "Directory org",
    }),
  });
  expect(created.status).toBe(201);
  const id = overlapCast(await created.json()).id;
  if (!isString(id)) throw new Error("org.id missing");
  ctx.config.organizationIssuerAllowlist = [
    ...(ctx.config.organizationIssuerAllowlist ?? []),
    `${id}|https://idp.example`,
  ];
  const configured = await app.request(`/v1/organizations/${id}`, {
    method: "PATCH",
    headers: json(ownerToken),
    body: JSON.stringify({ ssoIssuer: "https://idp.example" }),
  });
  expect(configured.status).toBe(200);
  return id;
}

async function directoryOrg(ownerId: string) {
  const { app, ctx } = plane();
  const owner = await verified(app, ownerId);
  const ownerToken = String(owner.accessToken);
  const orgId = await createOrg(app, ctx, ownerToken);
  return { app, ctx, orgId, ownerToken };
}
async function revokeMember(
  { app, ctx, orgId, ownerToken }: Awaited<ReturnType<typeof directoryOrg>>,
  kind: "ldap" | "saml",
  issuer: string,
  subject: string,
) {
  const member = await provisional(app);
  const linked = await attachVerifiedExternalIdentity(
    ctx,
    String(member.principalId),
    {
      kind,
      issuer,
      subject,
      correlationId: `seed-${subject}`,
    },
  );
  expect(linked.ok).toBe(true);
  const now = ctx.clock();
  await ctx.stores.organizationMemberships.upsert({
    organizationId: orgId,
    principalId: String(member.principalId),
    role: "member",
    createdAt: now,
    updatedAt: now,
  });

  const { token } = await mintScimToken(app, orgId, ownerToken);
  const created = await provisionUser(app, orgId, token, {
    externalId: subject,
    userName: `${subject}@acme.example`,
  });
  expect(created.status).toBe(201);
  const deactivated = await patchScim(
    app,
    usersPath(orgId, `/${String(created.body.id)}`),
    token,
    [{ op: "replace", path: "active", value: false }],
  );
  expect(deactivated.status).toBe(200);
  expect(
    await ctx.stores.organizationMemberships.find(
      orgId,
      String(member.principalId),
    ),
  ).toBeUndefined();
  return member;
}

describe("SCIM directory issuers", () => {
  it("revokes a member admitted by the organization LDAP directory", async () => {
    const orgFixture = await directoryOrg("dir-owner");
    const { ctx, orgId } = orgFixture;
    const directoryUrl = "ldaps://dir.acme.example:636/dc=acme?x=1";
    await ctx.stores.orgFederation.ldapConfigs.put({
      organizationId: orgId,
      url: directoryUrl,
      bindMode: "bind_template",
      bindTemplate: "uid={username},ou=people,dc=acme,dc=example",
      subjectAttribute: "entryUUID",
      attributeMap: {},
      groupRoleMap: {},
    });
    const issuer = ldapIssuer({
      organizationId: orgId,
      url: directoryUrl,
      bindMode: "bind_template",
      subjectAttribute: "entryUUID",
      attributeMap: {},
      groupRoleMap: {},
    });
    expect(issuer).toBe("ldaps://dir.acme.example:636");

    const member = await revokeMember(orgFixture, "ldap", issuer, "carol");
    const still = await orgFixture.app.request("/v1/organizations", {
      headers: auth(String(member.accessToken)),
    });
    expect(still.status).toBe(401);
  });

  it("revokes a native SAML member stored under the metadata entityID", async () => {
    const orgFixture = await directoryOrg("saml-owner");
    const { ctx, orgId } = orgFixture;
    const org = await ctx.stores.organizations.get(orgId);
    if (!org) throw new Error("org missing");
    await ctx.stores.organizations.set(orgId, {
      ...org,
      samlIssuer: SAML_ENTITY,
      samlMetadataXml: SAML_METADATA,
    });

    await revokeMember(orgFixture, "saml", SAML_ENTITY, "bea");
  });
});
