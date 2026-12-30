import { overlapCast } from "@opensesame/os-domain";
import { SignJWT, generateKeyPair } from "jose";
import { describe, expect, it } from "vitest";
import { PROVIDER_ID_JAG_TYP, SERVICE_ASSERTION_TYP } from "./constants.js";
import { AgentAuthError } from "./errors.js";
import { verifyProviderIdJag } from "./id-jag.js";

describe("verifyProviderIdJag", () => {
  type MintOpts = {
    typ?: string;
    iss?: string;
    aud?: string;
    sub?: string;
    jti?: string;
    iatOffset?: number;
    expOffset?: number;
    authTimeOffset?: number;
    emailVerified?: boolean;
    omitAuthTime?: boolean;
  };

  type MintClaims = {
    sub: string;
    email: string;
    email_verified: boolean;
    auth_time?: number;
  };

  function mintClaims(now: number, opts: MintOpts = {}): MintClaims {
    const claims: MintClaims = {
      sub: opts.sub ?? "user_1",
      email: "user@example.com",
      email_verified: opts.emailVerified ?? true,
    };
    if (!opts.omitAuthTime) {
      claims.auth_time = now + (opts.authTimeOffset ?? opts.iatOffset ?? 0);
    }
    return claims;
  }

  async function mint(opts: MintOpts = {}) {
    const { privateKey, publicKey } = await generateKeyPair("ES256");
    const now = Math.floor(Date.now() / 1000);
    const jwt = await new SignJWT(overlapCast(mintClaims(now, opts)))
      .setProtectedHeader({
        alg: "ES256",
        typ: opts.typ ?? PROVIDER_ID_JAG_TYP,
      })
      .setIssuer(opts.iss ?? "https://idp.example")
      .setAudience(opts.aud ?? "http://127.0.0.1:8788")
      .setJti(opts.jti ?? "jti-1")
      .setIssuedAt(now + (opts.iatOffset ?? 0))
      .setExpirationTime(now + (opts.expOffset ?? 300))
      .sign(privateKey);
    return { jwt, publicKey };
  }

  async function verify(options: MintOpts = {}, maxAgeSeconds = 600) {
    const { jwt, publicKey } = await mint(options);
    return verifyProviderIdJag(jwt, {
      issuer: "https://idp.example",
      audiences: ["http://127.0.0.1:8788"],
      maxAgeSeconds,
      maxAuthAgeSeconds: 3600,
      getKey: async () => publicKey,
    });
  }

  it("accepts a well-formed ID-JAG", async () => {
    const verified = await verify();
    expect(verified.subject).toBe("user_1");
    expect(verified.assertionId).toBe("jti-1");
    expect(verified.emailVerified).toBe(true);
  });

  it.each([
    ["an ID token typ", { typ: "JWT" }],
    ["the wrong audience", { aud: "https://other.example" }],
    ["an areg_ subject", { sub: "areg_not_a_user" }],
  ] as const)("rejects %s", async (_label, options) => {
    await expect(verify(options)).rejects.toBeInstanceOf(AgentAuthError);
  });

  it.each([
    ["a service assertion typ", { typ: SERVICE_ASSERTION_TYP }, 600],
    [
      "an assertion older than maxAgeSeconds",
      { iatOffset: -10_000, expOffset: 300 },
      300,
    ],
    ["an unverified identity", { emailVerified: false }, 600],
  ] as const)("rejects %s", async (_label, options, maxAge) => {
    await expect(verify(options, maxAge)).rejects.toMatchObject({
      error: "invalid_request",
    });
  });

  it.each([
    ["missing", { omitAuthTime: true }],
    ["stale", { authTimeOffset: -10_000 }],
  ] as const)(
    "rejects a %s auth_time with login_required",
    async (_label, options) => {
      await expect(verify(options)).rejects.toMatchObject({
        error: "login_required",
        status: 401,
      });
    },
  );
});
