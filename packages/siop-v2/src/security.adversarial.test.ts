import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { encodeBase64url, encodeUtf8 } from "./encoding.js";
import { type SiopV2ErrorCode, isSiopV2Error } from "./errors.js";
import {
  type BuildSelfIssuedIdTokenInput,
  type VerifySelfIssuedIdTokenInput,
  buildSelfIssuedIdToken,
  verifySelfIssuedIdToken,
} from "./id-token.js";
import { ecP256JwkThumbprint } from "./jwk.js";
import { p256Pair } from "./test-keys.js";

const audience = "https://rp.example/cb";
const now = 1_700_000_000;
const profile = { kind: "static" } as const;
const defaults = { profile, audience, nonce: "n1", nowSeconds: now };

async function tokenInput() {
  const { publicJwk, privateKey, privateJwk } = await p256Pair();
  return {
    input: { ...defaults, publicJwk, signingKey: privateKey },
    privateJwk,
  };
}

type Checks = Partial<Omit<VerifySelfIssuedIdTokenInput, "idToken">>;

function verify(idToken: string, checks: Checks = {}) {
  return verifySelfIssuedIdToken({
    idToken,
    expectedAudience: audience,
    expectedNonce: "n1",
    profile,
    nowSeconds: now,
    ...checks,
  });
}

function refused(idToken: string, code: SiopV2ErrorCode, checks?: Checks) {
  return expect(verify(idToken, checks)).rejects.toMatchObject({ code });
}

const segment = <T>(data: T) =>
  encodeBase64url(encodeUtf8(JSON.stringify(data)));

async function rejectHeader(alg: "none" | "HS256") {
  const payload = {
    iss: "https://self-issued.me/v2",
    sub: "x",
    aud: audience,
    nonce: "n",
    exp: 9_999_999_999,
    iat: 1,
  };
  const token = `${segment({ alg })}.${segment(payload)}.`;
  await refused(token, "algorithm_not_allowed", {
    expectedNonce: "n",
    nowSeconds: 100,
  });
}

function replaceClaim<T>(
  idToken: string,
  name: "sub_jwk" | "i_am_siop" | "sub",
  value: T,
) {
  const [h, p, s] = idToken.split(".");
  expect(h && p && s).toBeTruthy();
  const body = JSON.parse(Buffer.from(p ?? "", "base64url").toString("utf8"));
  body[name] = value;
  return `${h}.${segment(body)}.${s}`;
}

async function rejectPrivateKey() {
  const { input, privateJwk } = await tokenInput();
  const token = await buildSelfIssuedIdToken(input);
  const { x, y } = input.publicJwk;
  const tampered = replaceClaim(token, "sub_jwk", {
    kty: "EC",
    crv: "P-256",
    x,
    y,
    d: privateJwk.d,
  });
  try {
    await verify(tampered);
    expect.unreachable("expected refusal");
  } catch (thrown) {
    expect(thrown instanceof Error && isSiopV2Error(thrown)).toBe(true);
    if (thrown instanceof Error && isSiopV2Error(thrown)) {
      expect(thrown.code).toBe("invalid_sub_jwk");
    }
  }
}

async function rejectWrongKey() {
  const { input } = await tokenInput();
  const { privateKey } = await p256Pair();
  const token = await buildSelfIssuedIdToken({
    ...input,
    signingKey: privateKey,
  });
  await refused(token, "signature_invalid");
}

async function rejectExpired(input: BuildSelfIssuedIdTokenInput) {
  const token = await buildSelfIssuedIdToken({ ...input, ttlSeconds: 60 });
  await refused(token, "token_expired", {
    nowSeconds: now + 120,
    clockSkewSeconds: 0,
  });
}

async function signedClaims(
  iss: string,
  aud: string | string[],
  nonce: string,
) {
  const { privateKey, publicJwk } = await p256Pair();
  const sub = await ecP256JwkThumbprint(publicJwk);
  return new SignJWT({
    iss,
    sub,
    aud,
    nonce,
    exp: now + 300,
    iat: now,
    sub_jwk: publicJwk,
  })
    .setProtectedHeader({ alg: "ES256" })
    .sign(privateKey);
}

async function rejectMultipleAudiences() {
  const token = await signedClaims(
    "https://self-issued.me/v2",
    [audience, "https://other.example/cb"],
    "n1",
  );
  await refused(token, "audience_mismatch");
}

describe("security adversarial — Self-Issued ID Token", () => {
  it("refuses alg none and HS256 header confusion", async () => {
    await rejectHeader("none");
    await rejectHeader("HS256");
  });
  it("refuses private d in sub_jwk", rejectPrivateKey);
  it("refuses wrong signing key for sub_jwk", rejectWrongKey);
  it("refuses future iat and expired exp", async () => {
    const { input } = await tokenInput();
    const future = await buildSelfIssuedIdToken({
      ...input,
      nowSeconds: now + 3600,
    });
    await refused(future, "token_not_fresh", { clockSkewSeconds: 0 });
    await rejectExpired(input);
  });
  it("refuses aud arrays with more than one entry", rejectMultipleAudiences);
  it("refuses missing i_am_siop on dynamic profile", async () => {
    const issuer = "https://siop.example.com";
    const token = await signedClaims(issuer, audience, "dyn");
    await refused(token, "issuer_mismatch", {
      expectedNonce: "dyn",
      profile: { kind: "dynamic", issuer },
    });
  });
  it("refuses forged i_am_siop on static profile", async () => {
    const { input } = await tokenInput();
    const token = await buildSelfIssuedIdToken(input);
    await refused(replaceClaim(token, "i_am_siop", true), "issuer_mismatch");
  });
});

describe("adversarial ID Token cases", () => {
  it("refuses alg none before signature verify", () => rejectHeader("none"));
  it(
    "refuses signature when signing key does not match sub_jwk",
    rejectWrongKey,
  );
  it("refuses wrong aud and wrong nonce", async () => {
    const { input } = await tokenInput();
    const nonce = "expected-nonce";
    const token = await buildSelfIssuedIdToken({ ...input, nonce });
    await refused(token, "audience_mismatch", {
      expectedAudience: "https://other.example/cb",
      expectedNonce: nonce,
    });
    await refused(token, "nonce_mismatch", { expectedNonce: "wrong-nonce" });
  });
  it("refuses multi-entry aud arrays", rejectMultipleAudiences);
  it("refuses private d in sub_jwk", rejectPrivateKey);
  it("refuses expired tokens", async () => {
    const { input } = await tokenInput();
    await rejectExpired(input);
  });
  it("refuses thumbprint mismatch when sub is altered", async () => {
    const { input } = await tokenInput();
    const token = await buildSelfIssuedIdToken(input);
    const subject = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    await refused(replaceClaim(token, "sub", subject), "subject_mismatch");
  });
});
