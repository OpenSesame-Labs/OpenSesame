import { describe, expect, it } from "vitest";
import {
  type BuildSelfIssuedIdTokenInput,
  buildSelfIssuedIdToken,
  exportPublicEcP256Jwk,
  verifySelfIssuedIdToken,
} from "./id-token.js";
import { ecP256JwkThumbprint } from "./jwk.js";
import { MAX_EPOCH_SECONDS, MIN_EPOCH_SECONDS } from "./limits.js";
import { p256Pair } from "./test-keys.js";

const audience = "https://rp.example/cb";
const now = 1_700_000_000;
const loopbackIssuer = "http://localhost:5180/identity/siop";
const staticProfile = { kind: "static" } as const;

type TokenInput = Omit<BuildSelfIssuedIdTokenInput, "audience" | "nowSeconds">;
function issue(input: TokenInput) {
  return buildSelfIssuedIdToken({ ...input, audience, nowSeconds: now });
}
function verify(
  idToken: string,
  expectedNonce: string,
  profile: TokenInput["profile"] = staticProfile,
  nowSeconds = now,
) {
  return verifySelfIssuedIdToken({
    idToken,
    expectedAudience: audience,
    expectedNonce,
    profile,
    nowSeconds,
  });
}
async function dynamic(issuer: string, nonce: string) {
  const { privateJwk, publicJwk } = await p256Pair();
  const profile = { kind: "dynamic", issuer } as const;
  const token = await issue({
    profile,
    nonce,
    publicJwk,
    signingKey: privateJwk,
  });
  return verify(token, nonce, profile);
}

describe("Self-Issued ID Token — sign then independently verify", () => {
  it("round-trips static profile with imported public key verify path", async () => {
    const { privateKey, publicJwk } = await p256Pair();
    const nonce = "n-0S6_WzA2Mj";

    const idToken = await issue({
      profile: staticProfile,
      nonce,
      publicJwk,
      signingKey: privateKey,
      ttlSeconds: 600,
    });

    const verified = await verify(idToken, nonce, staticProfile, now + 10);

    expect(verified.iss).toBe("https://self-issued.me/v2");
    expect(verified.sub).toBe(await ecP256JwkThumbprint(publicJwk));
    expect(verified.iAmSiop).toBe(false);
    expect(verified.aud).toBe(audience);
    expect(verified.nonce).toBe(nonce);
  });

  it("round-trips optional kid, alg, and use on sub_jwk", async () => {
    const { privateKey, publicJwk } = await p256Pair();
    const enriched = {
      ...publicJwk,
      kid: "kid-1",
      alg: "ES256" as const,
      use: "sig" as const,
    };
    const nonce = "jwk-meta-nonce";

    const idToken = await issue({
      profile: staticProfile,
      nonce,
      publicJwk: enriched,
      signingKey: privateKey,
    });

    const verified = await verify(idToken, nonce);
    expect(verified.subJwk.kid).toBe("kid-1");
    expect(verified.subJwk.alg).toBe("ES256");
    expect(verified.subJwk.use).toBe("sig");
  });

  it("accepts aud as a single-element array matching client_id", async () => {
    const { privateKey, publicJwk } = await p256Pair();
    const nonce = "arr-aud-nonce";
    const sub = await ecP256JwkThumbprint(publicJwk);
    const { SignJWT } = await import("jose");
    const idToken = await new SignJWT({
      iss: "https://self-issued.me/v2",
      sub,
      aud: [audience],
      nonce,
      exp: now + 300,
      iat: now,
      sub_jwk: publicJwk,
    })
      .setProtectedHeader({ alg: "ES256" })
      .sign(privateKey);

    const verified = await verify(idToken, nonce);
    expect(verified.aud).toBe(audience);
  });

  it("round-trips dynamic profile with i_am_siop", async () => {
    const issuer = "https://siop.example.com";
    const verified = await dynamic(issuer, "dynamic-nonce");
    expect(verified.iss).toBe(issuer);
    expect(verified.iAmSiop).toBe(true);
    expect(verified.profile).toBe("dynamic");
  });

  it("allows loopback HTTP dynamic issuers for local dogfood", async () => {
    const issuer = loopbackIssuer;
    const verified = await dynamic(issuer, "loopback-nonce");
    expect(verified.iss).toBe(issuer);
    expect(verified.iAmSiop).toBe(true);
  });

  it("refuses non-loopback HTTP dynamic issuers at mint and verify", async () => {
    const { privateJwk, publicJwk } = await p256Pair();
    const nonce = "evil-nonce";
    const evilIssuer = "http://evil.example/identity/siop";
    const evilProfile = { kind: "dynamic" as const, issuer: evilIssuer };

    await expect(
      issue({
        profile: evilProfile,
        nonce,
        publicJwk,
        signingKey: privateJwk,
      }),
    ).rejects.toMatchObject({ code: "issuer_mismatch" });

    const { privateKey, publicJwk: loopbackPub } = await p256Pair();
    const idToken = await issue({
      profile: { kind: "dynamic", issuer: loopbackIssuer },
      nonce,
      publicJwk: loopbackPub,
      signingKey: privateKey,
    });

    await expect(verify(idToken, nonce, evilProfile)).rejects.toMatchObject({
      code: "issuer_mismatch",
    });
  });
});

describe("ID Token build limits", () => {
  it("refuses empty audience or nonce at mint", async () => {
    const { privateKey, publicJwk } = await p256Pair();
    const base = {
      profile: staticProfile,
      publicJwk,
      signingKey: privateKey,
      nowSeconds: 1_700_000_000,
    };
    await expect(
      buildSelfIssuedIdToken({ ...base, audience: "", nonce: "n" }),
    ).rejects.toMatchObject({ code: "malformed_request" });
    await expect(
      buildSelfIssuedIdToken({
        ...base,
        audience,
        nonce: "",
      }),
    ).rejects.toMatchObject({ code: "malformed_request" });
  });

  it("refuses nowSeconds outside the accepted epoch window", async () => {
    const { privateKey, publicJwk } = await p256Pair();
    const base = {
      profile: staticProfile,
      audience,
      nonce: "n1",
      publicJwk,
      signingKey: privateKey,
    };
    for (const nowSeconds of [
      MIN_EPOCH_SECONDS - 1,
      MAX_EPOCH_SECONDS + 1,
      1.5,
    ]) {
      await expect(
        buildSelfIssuedIdToken({ ...base, nowSeconds }),
      ).rejects.toMatchObject({ code: "limit_exceeded" });
    }
  });

  it("exportPublicEcP256Jwk returns the P-256 key type, curve and coordinates", async () => {
    const { privateKey } = await p256Pair();
    const exported = await exportPublicEcP256Jwk(privateKey);
    expect(exported.kty).toBe("EC");
    expect(exported.crv).toBe("P-256");
    expect(exported.x.length).toBeGreaterThan(0);
    expect(exported.y.length).toBeGreaterThan(0);
  });
});
