import { overlapCast } from "@opensesame/os-domain";
import { ID_JAG_ALGS, joseAlgAllowlist } from "@opensesame/policy";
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

  it("accepts a well-formed ID-JAG", async () => {
    const { jwt, publicKey } = await mint();
    const verified = await verifyProviderIdJag(jwt, {
      issuer: "https://idp.example",
      audiences: ["http://127.0.0.1:8788"],
      maxAgeSeconds: 600,
      maxAuthAgeSeconds: 3600,
      getKey: async () => publicKey,
    });
    expect(verified.subject).toBe("user_1");
    expect(verified.assertionId).toBe("jti-1");
    expect(verified.emailVerified).toBe(true);
  });

  it("rejects a service assertion typ", async () => {
    const { jwt, publicKey } = await mint({ typ: SERVICE_ASSERTION_TYP });
    await expect(
      verifyProviderIdJag(jwt, {
        issuer: "https://idp.example",
        audiences: ["http://127.0.0.1:8788"],
        maxAgeSeconds: 600,
        maxAuthAgeSeconds: 3600,
        getKey: async () => publicKey,
      }),
    ).rejects.toMatchObject({ error: "invalid_request" });
  });

  it("rejects an ID token typ", async () => {
    const { jwt, publicKey } = await mint({ typ: "JWT" });
    await expect(
      verifyProviderIdJag(jwt, {
        issuer: "https://idp.example",
        audiences: ["http://127.0.0.1:8788"],
        maxAgeSeconds: 600,
        maxAuthAgeSeconds: 3600,
        getKey: async () => publicKey,
      }),
    ).rejects.toBeInstanceOf(AgentAuthError);
  });

  it("rejects the wrong audience", async () => {
    const { jwt, publicKey } = await mint({ aud: "https://other.example" });
    await expect(
      verifyProviderIdJag(jwt, {
        issuer: "https://idp.example",
        audiences: ["http://127.0.0.1:8788"],
        maxAgeSeconds: 600,
        maxAuthAgeSeconds: 3600,
        getKey: async () => publicKey,
      }),
    ).rejects.toBeInstanceOf(AgentAuthError);
  });

  it("rejects an assertion older than maxAgeSeconds", async () => {
    const { jwt, publicKey } = await mint({
      iatOffset: -10_000,
      expOffset: 300,
    });
    await expect(
      verifyProviderIdJag(jwt, {
        issuer: "https://idp.example",
        audiences: ["http://127.0.0.1:8788"],
        maxAgeSeconds: 300,
        maxAuthAgeSeconds: 3600,
        getKey: async () => publicKey,
      }),
    ).rejects.toMatchObject({ error: "invalid_request" });
  });

  it("rejects an areg_ subject", async () => {
    const { jwt, publicKey } = await mint({ sub: "areg_not_a_user" });
    await expect(
      verifyProviderIdJag(jwt, {
        issuer: "https://idp.example",
        audiences: ["http://127.0.0.1:8788"],
        maxAgeSeconds: 600,
        maxAuthAgeSeconds: 3600,
        getKey: async () => publicKey,
      }),
    ).rejects.toBeInstanceOf(AgentAuthError);
  });

  it("rejects a missing auth_time with login_required", async () => {
    const { jwt, publicKey } = await mint({ omitAuthTime: true });
    await expect(
      verifyProviderIdJag(jwt, {
        issuer: "https://idp.example",
        audiences: ["http://127.0.0.1:8788"],
        maxAgeSeconds: 600,
        maxAuthAgeSeconds: 3600,
        getKey: async () => publicKey,
      }),
    ).rejects.toMatchObject({ error: "login_required", status: 401 });
  });

  it("rejects a stale auth_time with login_required", async () => {
    const { jwt, publicKey } = await mint({ authTimeOffset: -10_000 });
    await expect(
      verifyProviderIdJag(jwt, {
        issuer: "https://idp.example",
        audiences: ["http://127.0.0.1:8788"],
        maxAgeSeconds: 600,
        maxAuthAgeSeconds: 3600,
        getKey: async () => publicKey,
      }),
    ).rejects.toMatchObject({ error: "login_required", status: 401 });
  });

  it("rejects an unverified identity", async () => {
    const { jwt, publicKey } = await mint({ emailVerified: false });
    await expect(
      verifyProviderIdJag(jwt, {
        issuer: "https://idp.example",
        audiences: ["http://127.0.0.1:8788"],
        maxAgeSeconds: 600,
        maxAuthAgeSeconds: 3600,
        getKey: async () => publicKey,
      }),
    ).rejects.toMatchObject({ error: "invalid_request" });
  });

  it("accepts ES256 when the ID-JAG allowlist is passed explicitly", async () => {
    const { jwt, publicKey } = await mint();
    await expect(
      verifyProviderIdJag(jwt, {
        issuer: "https://idp.example",
        audiences: ["http://127.0.0.1:8788"],
        algorithms: ID_JAG_ALGS,
        maxAgeSeconds: 600,
        maxAuthAgeSeconds: 3600,
        getKey: async () => publicKey,
      }),
    ).resolves.toMatchObject({ subject: "user_1" });
  });

  it("accepts RS256 under the ID-JAG allowlist", async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const now = Math.floor(Date.now() / 1000);
    const jwt = await new SignJWT(overlapCast(mintClaims(now)))
      .setProtectedHeader({ alg: "RS256", typ: PROVIDER_ID_JAG_TYP })
      .setIssuer("https://idp.example")
      .setAudience("http://127.0.0.1:8788")
      .setJti("jti-rs")
      .setIssuedAt(now)
      .setExpirationTime(now + 300)
      .sign(privateKey);
    await expect(
      verifyProviderIdJag(jwt, {
        issuer: "https://idp.example",
        audiences: ["http://127.0.0.1:8788"],
        algorithms: ID_JAG_ALGS,
        maxAgeSeconds: 600,
        maxAuthAgeSeconds: 3600,
        getKey: async () => publicKey,
      }),
    ).resolves.toMatchObject({ subject: "user_1", assertionId: "jti-rs" });
  });

  it.each(["none", "ML-DSA-65"])(
    "rejects %s before resolving a key",
    async (alg) => {
      const header = Buffer.from(
        JSON.stringify({ alg, typ: PROVIDER_ID_JAG_TYP }),
      ).toString("base64url");
      const payload = Buffer.from(JSON.stringify({ sub: "user_1" })).toString(
        "base64url",
      );
      let keyRequested = false;
      await expect(
        verifyProviderIdJag(`${header}.${payload}.sig`, {
          issuer: "https://idp.example",
          audiences: ["http://127.0.0.1:8788"],
          maxAgeSeconds: 600,
          maxAuthAgeSeconds: 3600,
          getKey: async () => {
            keyRequested = true;
            throw new Error("unexpected key lookup");
          },
        }),
      ).rejects.toMatchObject({
        error: "invalid_request",
        errorDescription: "rejected assertion algorithm",
      });
      expect(keyRequested).toBe(false);
    },
  );

  it("rejects an ES256 token when the allowlist is RS256 only", async () => {
    const { jwt, publicKey } = await mint();
    let keyRequested = false;
    await expect(
      verifyProviderIdJag(jwt, {
        issuer: "https://idp.example",
        audiences: ["http://127.0.0.1:8788"],
        algorithms: joseAlgAllowlist(["RS256"]),
        maxAgeSeconds: 600,
        maxAuthAgeSeconds: 3600,
        getKey: async () => {
          keyRequested = true;
          return publicKey;
        },
      }),
    ).rejects.toBeInstanceOf(AgentAuthError);
    expect(keyRequested).toBe(false);
  });
});
