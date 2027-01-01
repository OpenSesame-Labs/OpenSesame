import { overlapCast } from "@opensesame/os-domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createControlPlane } from "../create-app.js";
import {
  orgAssertionSeams,
  resetOrgAssertionCaches,
} from "../routes/org-assertion.js";
import {
  ISSUER,
  guest,
  link,
  readMe,
  stubIssuer,
} from "./link-id-token-kit.js";

describe("claiming a guest principal with an upstream id_token", () => {
  const originalDiscover = orgAssertionSeams.discoverJwksUri;

  afterEach(() => {
    orgAssertionSeams.discoverJwksUri = originalDiscover;
    resetOrgAssertionCaches();
    vi.unstubAllGlobals();
  });

  it("promotes the same principal when the id_token verifies", async () => {
    const sign = await stubIssuer();
    const { app } = createControlPlane();
    const created = await guest(app);
    const token = await sign("alice@upstream");

    const linked = await link(app, created.accessToken, token);
    expect(linked.status).toBe(201);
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
      config: {
        port: 0,
        publicUrl: "http://127.0.0.1:8788",
        issuer: "http://127.0.0.1:8788",
        trustedUpstreamIssuers: [ISSUER],
      },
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
        port: 0,
        publicUrl: "http://127.0.0.1:8788",
        issuer: "http://127.0.0.1:8788",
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
    const token = [
      Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString(
        "base64url",
      ),
      Buffer.from(
        JSON.stringify({ iss: "https://evil.example", sub: "x" }),
      ).toString("base64url"),
      "sig",
    ].join(".");
    const linked = await link(app, created.accessToken, token);
    expect(linked.status).toBe(403);
    expect(overlapCast(await linked.json()).error).toBe("untrusted_issuer");
  });
});
