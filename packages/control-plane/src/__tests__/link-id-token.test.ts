import { overlapCast } from "@opensesame/os-domain";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createControlPlane } from "../create-app.js";
import {
  orgAssertionSeams,
  resetOrgAssertionCaches,
} from "../routes/org-assertion.js";
import type { App } from "./control-plane-fixture.js";
import {
  auth,
  baseTestConfig,
  provisional as guest,
} from "./organization-tenant-fixture.js";

const originalDiscover = orgAssertionSeams.discoverJwksUri;

afterEach(() => {
  orgAssertionSeams.discoverJwksUri = originalDiscover;
  resetOrgAssertionCaches();
  vi.unstubAllGlobals();
});

const ISSUER = "http://127.0.0.1:9090";

async function stubIssuer() {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const header = { alg: "RS256", kid: "claim-1" };
  const jwk = { ...(await exportJWK(publicKey)), ...header, use: "sig" };

  orgAssertionSeams.discoverJwksUri = async () => `${ISSUER}/jwks`;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ keys: [jwk] })),
  );
  return (
    subject: string,
    { issuer = ISSUER, audience = "origin:http://127.0.0.1:8788" } = {},
  ) =>
    new SignJWT({})
      .setProtectedHeader(header)
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(subject)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
}

function link(app: App, bearer: string, idToken: string, cookie?: string) {
  const headers = { ...auth(bearer), "content-type": "application/json" };
  return app.request("/v1/principals/link-identities", {
    method: "POST",
    headers: cookie ? { ...headers, cookie } : headers,
    body: JSON.stringify({ idToken }),
  });
}

function readMe(app: App, bearer: string) {
  return app.request("/v1/principals/me", { headers: auth(bearer) });
}

async function linkedGuest(subject: string) {
  const sign = await stubIssuer();
  const { app } = createControlPlane();
  const first = await guest(app);
  const token = await sign(subject);
  const linked = await link(app, first.accessToken, token);
  expect(linked.status).toBe(201);
  return { app, first, token, sign, linked };
}

describe("claiming a guest principal with an upstream id_token", () => {
  it("promotes the same principal when the id_token verifies", async () => {
    const { app, first: created, linked } = await linkedGuest("alice@upstream");
    expect(overlapCast(await linked.json())).toMatchObject({
      principalId: created.principalId,
      identity: {
        issuer: ISSUER,
        subject: "alice@upstream",
        assurance: "verified",
      },
    });

    const me = await readMe(app, created.accessToken);
    expect(overlapCast(await me.json())).toMatchObject({
      id: created.principalId,
      assurance: "verified",
    });
  });

  it("refuses a correctly signed token issued for another client without attaching identity", async () => {
    const sign = await stubIssuer();
    const { app } = createControlPlane();
    const created = await guest(app);
    const token = await sign("foreign@upstream", {
      audience: "origin:https://foreign.example",
    });
    const linked = await link(app, created.accessToken, token);
    expect(linked.status).toBe(401);
    const me = await readMe(app, created.accessToken);
    expect(overlapCast(await me.json()).assurance).toBe("provisional");
  });

  it("accepts a token whose issuer carries a legal trailing slash", async () => {
    const sign = await stubIssuer();
    const { app } = createControlPlane({
      config: { ...baseTestConfig(), trustedUpstreamIssuers: [ISSUER] },
    });
    const created = await guest(app);
    const token = await sign("slash@upstream", { issuer: `${ISSUER}/` });

    const linked = await link(app, created.accessToken, token);
    expect(linked.status).toBe(201);
    const { identity } = overlapCast(await linked.json());
    expect(overlapCast(identity).issuer).toBe(ISSUER);
  });

  it("promotes the same principal when self-asserted links are off", async () => {
    const sign = await stubIssuer();
    const { app } = createControlPlane({
      config: {
        ...baseTestConfig(),
        allowDevDefaults: false,
        claimPepper: "prod-claim-pepper-for-test-only",
        isProduction: false,
        trustedUpstreamIssuers: [ISSUER],
      },
      processEnv: {
        ...process.env,
        OPENSESAME_ALLOW_DEV_DEFAULTS: "0",
        OPENSESAME_CLAIM_PEPPER: "prod-claim-pepper-for-test-only",
        NODE_ENV: "development",
      },
    });
    const created = await guest(app);
    const token = await sign("alice@upstream");

    const linked = await link(app, created.accessToken, token);
    expect(linked.status).toBe(201);
    expect(overlapCast(await linked.json()).principalId).toBe(
      created.principalId,
    );

    const me = await readMe(app, created.accessToken);
    expect(overlapCast(await me.json())).toMatchObject({
      id: created.principalId,
      assurance: "verified",
    });
  });

  it("refuses an issuer that is not on the allowlist", async () => {
    const { app } = createControlPlane();
    const created = await guest(app);
    const head = { alg: "RS256", typ: "JWT" };
    const body = { iss: "https://evil.example", sub: "x" };
    const parts = [head, body].map((value) =>
      Buffer.from(JSON.stringify(value)).toString("base64url"),
    );
    const token = [...parts, "sig"].join(".");
    const linked = await link(app, created.accessToken, token);
    expect(linked.status).toBe(403);
    expect(overlapCast(await linked.json()).error).toBe("untrusted_issuer");
  });
});

describe("an id_token for a subject another principal already owns", () => {
  it("rebinds a throwaway provisional to the existing principal on return sign-in", async () => {
    const { app, first, token } = await linkedGuest("returning@upstream");

    const second = await guest(app);
    expect(second.principalId).not.toBe(first.principalId);
    const rebound = await link(app, second.accessToken, token);
    expect(rebound.status).toBe(200);
    const body = overlapCast(await rebound.json());
    expect(body.principalId).toBe(first.principalId);
    expect(body.accessToken).toBeTruthy();
    const me = await readMe(app, String(body.accessToken));
    expect(overlapCast(await me.json()).id).toBe(first.principalId);
  });

  it("keeps the rebound session alive when the old Bearer is revoked without its cookie", async () => {
    const { app, first, token } = await linkedGuest("surviving@upstream");
    const second = await guest(app);
    const rebound = await link(app, second.accessToken, token);
    expect(rebound.status).toBe(200);
    const body = overlapCast(await rebound.json());
    const cookie = rebound.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(body.accessToken);

    const oldMe = await readMe(app, second.accessToken);
    expect(oldMe.status).toBe(401);
    // The client withholds the cookie, which now names the new session.
    const revoke = await app.request("/v1/principals/provisional/revoke", {
      method: "POST",
      headers: auth(second.accessToken),
    });
    expect([204, 401]).toContain(revoke.status);
    const session = { cookie: cookie.split(";")[0] ?? "" };
    for (const headers of [auth(String(body.accessToken)), session]) {
      const me = await app.request("/v1/principals/me", { headers });
      expect(me.status).toBe(200);
      expect(overlapCast(await me.json()).id).toBe(first.principalId);
    }
  });

  it("ends a distinct cookie session the rebind request also carried", {
    timeout: 30_000,
  }, async () => {
    // The rebind overwrites a second cookie, whose session must end too.
    const { app, first, token } = await linkedGuest("orphan@upstream");

    const bearerGuest = await guest(app);
    const cookieGuest = await guest(app);
    const cookie = `os_provisional=${cookieGuest.accessToken}`;
    const rebound = await link(app, bearerGuest.accessToken, token, cookie);
    expect(rebound.status).toBe(200);
    const { principalId } = overlapCast(await rebound.json());
    expect(principalId).toBe(first.principalId);

    for (const session of [bearerGuest, cookieGuest]) {
      expect((await readMe(app, session.accessToken)).status).toBe(401);
    }
  });

  it("still refuses a registered caller whose subject another principal owns", {
    timeout: 30_000,
  }, async () => {
    const { app, sign, token: theirs } = await linkedGuest("theirs@upstream");
    // Merging two registered accounts requires dual authentication.
    const second = await guest(app);
    const mine = await sign("mine@upstream");
    expect((await link(app, second.accessToken, mine)).status).toBe(201);
    const refused = await link(app, second.accessToken, theirs);
    expect(refused.status).toBe(409);
    expect(overlapCast(await refused.json()).accessToken).toBeUndefined();
  });
});
