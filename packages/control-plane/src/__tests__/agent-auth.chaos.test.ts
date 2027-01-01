import { isString, overlapCast } from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import { safeAgentAuthReturnTo } from "../ui/agent-auth-pages.js";
import { app, json } from "./agent-auth-kit.js";

/**
 * Chaos for AgentAuth. Concurrent claim completion and token exchange must
 * fail closed: at most one completion wins, and a revoked or pre-claim token
 * never gains post-claim authority because another request finished first.
 */

describe("AgentAuth chaos", () => {
  it("two completions of the same user_code admit at most one winner", async () => {
    const hono = await app();
    const registered = await json(
      await hono.request("/agent/identity", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "anonymous" }),
      }),
    );
    const started = await json(
      await hono.request("/agent/identity/claim", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          claim_token: registered.claim_token,
          email: "owner@example.com",
        }),
      }),
    );
    const userCode = String(overlapCast(started.claim_attempt).user_code);
    const returnTo = new URL(
      String(overlapCast(started.claim_attempt).verification_uri),
    ).searchParams.get("return_to");
    const claimAttemptToken = new URL(
      returnTo ?? "",
      "http://127.0.0.1:8788",
    ).searchParams.get("claim_attempt_token");

    const created = await json(
      await hono.request("/v1/principals/provisional", { method: "POST" }),
    );
    const auth = { authorization: `Bearer ${created.accessToken}` };
    const linked = await hono.request("/v1/principals/link-identities", {
      method: "POST",
      headers: {
        ...auth,
        "content-type": "application/json",
        "idempotency-key": "chaos-owner@example.com",
      },
      body: JSON.stringify({
        kind: "oidc",
        issuer: "https://mock.example",
        subject: "sub-owner@example.com",
        emailNormalized: "owner@example.com",
        emailVerified: true,
        assurance: "verified",
      }),
    });
    expect(linked.status).toBe(201);

    const attempts = await Promise.all(
      [0, 1].map(() =>
        hono.request("/agent/identity/claim/complete", {
          method: "POST",
          headers: { ...auth, "content-type": "application/json" },
          body: JSON.stringify({
            claim_attempt_token: claimAttemptToken,
            user_code: userCode,
          }),
        }),
      ),
    );
    const wins = attempts.filter((res) => res.status === 200).length;
    expect(wins).toBe(1);
    expect(
      attempts.some((res) => res.status === 409 || res.status === 400),
    ).toBe(true);
  });

  it("forged JWTs and none-alg tokens never mint an access token", async () => {
    const hono = await app();
    const garbage = [
      "",
      "not-a-jwt",
      "a.b.c",
      "eyJhbGciOiJub25lIn0.eyJzdWIiOiJhcmVnX3gifQ.", // gitleaks:allow -- synthetic security test vector
    ];
    for (const assertion of garbage) {
      const res = await hono.request("/oauth2/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion,
        }),
      });
      expect(res.status, assertion).toBe(400);
    }
  });
});

/**
 * Seeded parser fuzz for AgentAuth request discriminators and return_to.
 * Lives next to the routes rather than tests/fuzz/jazzer so it can drive Hono
 * without inverting the package dependency graph. The Jazzer targets cover
 * the token and contract parsers.
 */

function makeRng(seed: number): () => number {
  let x = seed || 0x9e3779b9;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 0x1_0000_0000;
  };
}

function randomString(rng: () => number, maxLen: number): string {
  const alphabet =
    'abcdefghijklmnopqrstuvwxyz0123456789-_=+/\\{}[]":,. \n\té中😀';
  const len = Math.floor(rng() * maxLen);
  let out = "";
  for (let i = 0; i < len; i++) {
    out += alphabet[Math.floor(rng() * alphabet.length)] ?? "a";
  }
  return out;
}

describe("AgentAuth fuzz", () => {
  it("register never throws on arbitrary JSON bodies", async () => {
    const hono = await app();
    const rng = makeRng(0x51fed);
    for (let i = 0; i < 64; i++) {
      const bodies = [
        randomString(rng, 80),
        { type: randomString(rng, 12) },
        { type: "anonymous", extra: randomString(rng, 40) },
        { type: "service_auth", login_hint: randomString(rng, 40) },
        { type: "identity_assertion", assertion: randomString(rng, 40) },
        null,
        [],
      ];
      const body = bodies[Math.floor(rng() * bodies.length)];
      const res = await hono.request("/agent/identity", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: isString(body) ? body : JSON.stringify(body),
      });
      expect(res.status).toBeGreaterThanOrEqual(200);
      expect(res.status).toBeLessThan(500);
    }
  });

  it("safeAgentAuthReturnTo never yields an off-site href", () => {
    const rng = makeRng(0xc1a17);
    for (let i = 0; i < 128; i++) {
      const value = randomString(rng, 64);
      const out = safeAgentAuthReturnTo(value);
      expect(out.startsWith("/")).toBe(true);
      expect(out.startsWith("//")).toBe(false);
      expect(out.includes("://")).toBe(false);
      expect(out.includes("\\")).toBe(false);
    }
  });
});
