import type { JsonObject } from "@opensesame/os-domain";
import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { AuthError } from "./errors.js";
import { verifyIdToken } from "./id-token.js";
import { assertAllowedJwtAlgorithm, parseJwtPayload } from "./jwt-utils.js";
import { ISSUER, mintKeys } from "./verifier-test-support.js";

const AUDIENCE = "origin:https://app.example.com";

function encoded(value: JsonObject) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

async function verifyWithNonce(nonce: string, audience = AUDIENCE) {
  const { privateKey, jwks } = await mintKeys();
  const token = await new SignJWT({ nonce })
    .setProtectedHeader({ alg: "RS256", kid: "test-1" })
    .setIssuer(ISSUER)
    .setAudience(audience)
    .setSubject("pairwise-sub")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
  return verifyIdToken(token, {
    issuer: ISSUER,
    audience: AUDIENCE,
    jwks,
    nonce: "abc",
  });
}

describe("verifyIdToken", () => {
  it("verifies iss, aud, exp, and nonce", async () => {
    const verified = await verifyWithNonce("abc");
    expect(verified.sub).toBe("pairwise-sub");
    expect(verified.nonce).toBe("abc");
  });

  it("maps a nonce mismatch to AuthError", async () => {
    await expect(verifyWithNonce("other")).rejects.toMatchObject({
      name: "AuthError",
      code: "nonce_mismatch",
    });
  });

  it("rejects HS256 and none", async () => {
    await expect(
      verifyIdToken("eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.", {
        issuer: ISSUER,
        audience: AUDIENCE,
        jwks: { keys: [] },
      }),
    ).rejects.toBeInstanceOf(AuthError);

    const none = `${encoded({ alg: "HS256", typ: "JWT" })}.${encoded({ sub: "x", iss: ISSUER, aud: AUDIENCE, exp: 9999999999 })}.sig`;
    await expect(
      verifyIdToken(none, {
        issuer: ISSUER,
        audience: AUDIENCE,
        jwks: { keys: [] },
      }),
    ).rejects.toMatchObject({ code: "invalid_algorithm" });
  });

  it("requires an expiry and refuses an access-token type header", async () => {
    const { privateKey, jwks } = await mintKeys();
    const noExpiry = await new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "test-1" })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject("pairwise-sub")
      .setIssuedAt()
      .sign(privateKey);
    await expect(
      verifyIdToken(noExpiry, { issuer: ISSUER, audience: AUDIENCE, jwks }),
    ).rejects.toBeInstanceOf(AuthError);

    const accessToken = await new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "test-1", typ: "at+jwt" })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject("pairwise-sub")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
    await expect(
      verifyIdToken(accessToken, { issuer: ISSUER, audience: AUDIENCE, jwks }),
    ).rejects.toMatchObject({ code: "invalid_token" });
  });

  it("maps a wrong audience to invalid_audience", async () => {
    await expect(verifyWithNonce("abc", "other")).rejects.toMatchObject({
      code: "invalid_audience",
    });
  });

  it("refuses a remote issuer that points JWKS at private space", async () => {
    const header = encoded({ alg: "RS256", typ: "JWT" });
    const payload = encoded({
      sub: "x",
      iss: "https://remote.example",
      aud: AUDIENCE,
    });
    await expect(
      verifyIdToken(`${header}.${payload}.sig`, {
        issuer: "https://remote.example",
        audience: AUDIENCE,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              issuer: "https://remote.example",
              jwks_uri: "http://127.0.0.1:9200/jwks",
            }),
            { status: 200 },
          ),
      }),
    ).rejects.toThrow(/private or loopback host|must use https/u);
  });
});

describe("parseJwtPayload", () => {
  it("adversarial: rejects payloads nested beyond the parser limit", () => {
    let payload = {};
    for (let depth = 0; depth < 34; depth += 1) payload = { nested: payload };

    expect(() => parseJwtPayload(payload)).toThrow("not valid JSON");
  });
});

describe("assertAllowedJwtAlgorithm", () => {
  it.each([[123], [null], [{}], [["ES256"]]])(
    "rejects a non-string alg header without a TypeError: %j",
    (alg) => {
      expect(() =>
        assertAllowedJwtAlgorithm(`${encoded({ alg })}.e30.`),
      ).toThrow(AuthError);
    },
  );
});
