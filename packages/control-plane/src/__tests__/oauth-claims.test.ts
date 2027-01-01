import { type JsonObject, overlapCast } from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import { type App, createTestControlPlane } from "./control-plane-fixture.js";
import {
  auth,
  createOrg,
  identified,
  verified,
} from "./organization-tenant-fixture.js";

const clients = "/v1/oauth/clients";

type Method = "POST" | "PATCH" | "PUT";
function payload(token: string, method: Method, body: JsonObject) {
  return {
    method,
    headers: { ...auth(token), "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function registration(displayName: string, host: string) {
  const sectorIdentifier = `https://${host}.example`;
  return {
    displayName,
    redirectUris: [`${sectorIdentifier}/cb`],
    sectorIdentifier,
  };
}

async function register(app: App, token: string, name: string, host: string) {
  const request = payload(token, "POST", registration(name, host));
  const result = await app.request(clients, request);
  expect(result.status).toBe(201);
  const { id } = identified.parse(await result.json());
  return `${clients}/${id}`;
}

describe("ADV-23 scoped application administration", () => {
  it("denies another app, owner self-assignment, tenant user list, and public client_credentials", async () => {
    const { app } = createTestControlPlane();
    const { accessToken: owner } = await verified(app, "adv23-owner");
    const other = await verified(app, "adv23-other");
    const client = await register(app, owner, "App A", "AppA");
    await register(app, other.accessToken, "App B", "AppB");

    const patch = (token: string, body: JsonObject) =>
      app.request(client, payload(token, "PATCH", body));
    const stolen = await patch(other.accessToken, { displayName: "Stolen" });
    expect(stolen.status).toBe(404);
    const ownerChange = await patch(owner, {
      ownerPrincipalId: other.principalId,
    });
    expect(ownerChange.status).toBe(400);

    const asOther = { headers: auth(other.accessToken) };
    expect((await app.request(`${client}/claims`, asOther)).status).toBe(404);
    const org = await createOrg(app, owner, "adv23-org", "ADV23");
    expect(org.status).toBe(201);
    const { id } = identified.parse(await org.json());
    const list = `/v1/organizations/${id}/members`;
    const members = await app.request(list, asOther);
    expect(members.status).toBe(404);

    for (const [name, host, tokenEndpointAuthMethod] of [
      ["Public CC", "publiccc", "none"],
      ["Workload", "workload", "private_key_jwt"],
    ] as const) {
      const request = payload(owner, "POST", {
        ...registration(name, host),
        grantTypes: ["client_credentials"],
        tokenEndpointAuthMethod,
      });
      expect((await app.request(clients, request)).status, name).toBe(400);
    }
  });
});

describe("hosted claim mapping adapter", () => {
  it("wires findAccount lookup so missing ids issue no account", async () => {
    const { app, ctx } = createTestControlPlane();
    const findAccount = ctx.oauth.configuration.findAccount;
    await expect(findAccount?.({}, "does-not-exist")).resolves.toBeUndefined();
    const owner = await verified(app, "lookup-owner");
    const account = await findAccount?.({}, owner.principalId);
    if (!account) throw new Error("Expected a hosted account");
    expect(account.accountId).toBe(owner.principalId);
    await expect(account.claims("id_token", "openid")).resolves.toEqual({
      sub: owner.principalId,
    });
  });

  it("previews unsigned claims from the issuance projector and refuses reserved overrides", async () => {
    const { app } = createTestControlPlane();
    const { accessToken: token } = await verified(app, "claims-owner");
    const client = await register(app, token, "Claims RP", "claimsrp");
    const put = (body: JsonObject) =>
      app.request(`${client}/claims`, payload(token, "PUT", body));
    const reserved = await put({ claims: { sub: "spoofed" } });
    expect(reserved.status).toBe(400);
    const mapping = await put({ allow: ["name", "email"] });
    expect(mapping.status).toBe(200);
    const preview = await app.request(
      `${client}/claim-preview`,
      payload(token, "POST", {
        scopes: ["openid", "profile", "email"],
        persona: {
          name: "Ada",
          email: "ada@example.test",
          emailVerified: true,
          emailAuthoritative: true,
        },
      }),
    );
    expect(preview.status).toBe(200);
    const body = overlapCast(await preview.json());
    expect(body.signed).toBe(false);
    expect(overlapCast(body.claims).sub).toBe("synthetic-preview-sub");
    expect(overlapCast(body.claims).name).toBe("Ada");
    expect(body.claims).not.toHaveProperty("access_token");
  });
});
