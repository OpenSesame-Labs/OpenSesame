import { randomBytes } from "node:crypto";
import type { UpdateOrganizationRequest } from "@opensesame/contracts";
import { describe, expect, it } from "vitest";
import {
  type CreateControlPlaneOptions,
  createControlPlane,
} from "../create-app.js";

import { enterpriseOwner } from "./enterprise-signin.test-support.js";
import { baseTestConfig } from "./organization-tenant-fixture.js";

async function organization(
  protocol: "OIDC" | "SAML",
  config: NonNullable<CreateControlPlaneOptions["config"]>,
) {
  const { app, ctx } = createControlPlane({ config });
  const slug = `${protocol.toLowerCase()}-config`;
  const id = `org:${slug}`;
  const headers = await enterpriseOwner(
    { app, ctx },
    id,
    slug,
    `${protocol} configuration`,
  );
  const url = `/v1/organizations/${encodeURIComponent(id)}`;
  async function patch(body: UpdateOrganizationRequest, status = 200) {
    const response = await app.request(url, {
      method: "PATCH",
      headers,
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(status);
    return response;
  }
  return {
    app,
    ctx,
    id,
    url,
    patch,
    read: () => ctx.stores.organizations.get(id),
  };
}

describe("organization OIDC credential configuration", () => {
  it("retains write-only secrets only for the issuer and client that received them", async () => {
    const issuers = [
      "https://idp.example",
      "https://other.example",
      "https://third.example",
    ] as const;
    const { patch, ctx, id, read } = await organization("OIDC", {
      organizationIssuerAllowlist: [...issuers],
    });
    ctx.config.organizationIssuerAllowlist = issuers.map(
      (issuer) => `${id}|${issuer}`,
    );
    const secret = randomBytes(24).toString("base64url");
    const first = await patch({
      ssoIssuer: issuers[0],
      ssoClientId: "client-a",
      ssoClientSecret: secret,
    });
    expect(await first.text()).not.toContain(secret);
    await patch({ displayName: "Renamed" });
    expect((await read())?.ssoClientSecret).toBe(secret);
    await patch({ ssoClientId: "client-b" });
    expect((await read())?.ssoClientSecret).toBeUndefined();
    await patch({ ssoClientSecret: secret });
    await patch({ ssoIssuer: issuers[1] });
    expect((await read())?.ssoClientSecret).toBeUndefined();
    const replacement = randomBytes(24).toString("base64url");
    await patch({
      ssoIssuer: issuers[2],
      ssoClientId: "client-c",
      ssoClientSecret: replacement,
    });
    expect((await read())?.ssoClientSecret).toBe(replacement);
  });
});
describe("native SAML entity configuration fences", () => {
  it("accepts a native URN while preserving broker, metadata and deployment claim guards", async () => {
    const { app, ctx, id, url, read, patch } = await organization("SAML", {
      ...baseTestConfig(),
      allowDevDefaults: false,
    });
    const native = {
      samlIssuer: "urn:example:idp:acme",
      samlMetadataUrl: "https://idp.example/metadata",
      samlMetadataXml: null,
    };
    ctx.config.organizationIssuerAllowlist = [
      ...(ctx.config.organizationIssuerAllowlist ?? []),
      `${id}|${native.samlIssuer}`,
    ];
    await patch(native);
    expect((await read())?.samlIssuer).toBe(native.samlIssuer);
    for (const invalid of [
      { samlMetadataUrl: null },
      { samlIssuer: "http://127.0.0.1:8788" },
      { samlMetadataUrl: "https://169.254.169.254/metadata" },
      { samlIssuer: "https://169.254.169.254", samlMetadataUrl: null },
    ])
      await patch(invalid, 400);
    expect((await read())?.samlIssuer).toBe(native.samlIssuer);
    const denied = await app.request(url, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(native),
    });
    expect(denied.status).toBe(401);
  });
});
