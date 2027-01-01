import type { JsonObject } from "@opensesame/os-domain";
import { SignJWT } from "jose";
import { afterEach, expect, it, vi } from "vitest";
import { assertCallbackTransaction } from "./callback-transaction.js";
import {
  fetchOidcJson,
  verifyBrowserIdToken,
  verifyBrowserIdTokenClaims,
  verifyRestoredBrowserIdToken,
} from "./oidc-validation.js";
import {
  type TestSigningKey,
  createTestSigningKey,
} from "./test/jwt-fixtures.js";

afterEach(() => vi.restoreAllMocks());
const issuer = "https://identity.example";
const redirectUri = "https://rp.example/callback";

const jwksUri = `${issuer}/jwks`;
const client = { issuer, clientId: "rp", jwksUri };
function sign(keys: TestSigningKey, claims: JsonObject) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "ES256", kid: "test-signing-key" })
    .sign(keys.privateKey);
}
function verifyKeySet(keys: TestSigningKey["jwks"]["keys"]) {
  return verifyBrowserIdToken({
    ...client,
    token: "a.b.c",
    nonce: "nonce",
    fetchImpl: async () => new Response(JSON.stringify({ keys })),
  });
}

it("rejects forged/default tokens without fetching message-supplied key metadata", async () => {
  const keys = await createTestSigningKey("ES256");
  const seen: string[] = [];
  const forged = `${btoa(JSON.stringify({ alg: "none", jku: "https://attacker.example/jwks" }))}.${btoa(JSON.stringify({ sub: "forged" }))}.x`;
  await expect(
    verifyBrowserIdToken({
      token: forged,
      nonce: "transaction-nonce",
      ...client,
      fetchImpl: async (input) => {
        seen.push(String(input));
        return new Response(JSON.stringify(keys.jwks));
      },
    }),
  ).rejects.toThrow();
  expect(seen).toEqual([jwksUri]);
});

it("rejects missing mandatory claims, future issuance, not-before and ambiguous audiences", async () => {
  const keys = await createTestSigningKey("ES256");
  const now = Math.floor(Date.now() / 1000);
  const base: JsonObject = {
    sub: "user",
    iss: issuer,
    aud: "rp",
    nonce: "nonce",
    iat: now,
    exp: now + 300,
  };
  const cases: JsonObject[] = [
    ...["sub", "iss", "aud", "nonce", "iat", "exp"].map((name) =>
      Object.fromEntries(Object.entries(base).filter(([key]) => key !== name)),
    ),
    { ...base, iat: now + 60 },
    { ...base, nbf: now + 60 },
    { ...base, aud: ["rp", "another"] },
    { ...base, azp: "another" },
  ];
  for (const claims of cases) {
    const token = await sign(keys, claims);
    await expect(
      verifyBrowserIdToken({
        token,
        nonce: "nonce",
        ...client,
        fetchImpl: async () => new Response(JSON.stringify(keys.jwks)),
      }),
    ).rejects.toThrow();
  }
});

it("bounds discovery/JWKS/token bytes and refuses redirect responses", async () => {
  const seen: RequestInit[] = [];
  await expect(
    fetchOidcJson(async (_input, init) => {
      if (init) seen.push(init);
      return new Response("x".repeat(262145));
    }, jwksUri),
  ).rejects.toThrow(/too large/);
  expect(seen[0]).toMatchObject({
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
  });
  await expect(
    fetchOidcJson(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://attacker.example" },
        }),
      jwksUri,
    ),
  ).rejects.toThrow(/refused/);
  await expect(
    verifyKeySet(Array.from({ length: 33 }, () => ({}))),
  ).rejects.toThrow(/key count/);
});

it("cancels a stalled response body when its request deadline expires", async () => {
  const controller = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
  let cancelled = false;
  const result = fetchOidcJson(
    async () =>
      new Response(
        new ReadableStream({
          cancel() {
            cancelled = true;
          },
        }),
      ),
    jwksUri,
  );
  await Promise.resolve();
  await Promise.resolve();
  controller.abort();
  await expect(result).rejects.toThrow();
  expect(cancelled).toBe(true);
});

it("rejects private key remnants, remote references, duplicate identifiers and caller cancellation", async () => {
  const keys = await createTestSigningKey("ES256");
  for (const field of ["p", "q", "dp", "dq", "qi", "oth", "jku", "x5u"]) {
    await expect(
      verifyKeySet([{ ...keys.publicJwk, [field]: "forbidden" }]),
    ).rejects.toThrow(/public keys/);
  }
  await expect(verifyKeySet([keys.publicJwk, keys.publicJwk])).rejects.toThrow(
    /duplicate/,
  );
  const controller = new AbortController();
  controller.abort();
  await expect(
    fetchOidcJson(
      async (_input, init) => {
        init?.signal?.throwIfAborted();
        return Response.json({});
      },
      jwksUri,
      { signal: controller.signal },
    ),
  ).rejects.toThrow();
});

it("binds the callback to exact issuer, redirect, age and unambiguous response fields", () => {
  const tx = {
    state: "state",
    codeVerifier: "verifier",
    nonce: "nonce",
    issuer,
    redirectUri,
    createdAt: Date.now(),
  };
  const callback = new URL(
    `${redirectUri}?code=code&state=state&iss=${encodeURIComponent(issuer)}`,
  );
  const check = (transaction = tx, url = callback) =>
    assertCallbackTransaction(transaction, url, issuer, redirectUri);
  expect(() => check()).not.toThrow();
  for (const altered of [
    { ...tx, issuer: "https://other.example" },
    { ...tx, createdAt: Date.now() - 300001 },
    { ...tx, createdAt: Date.now() + 60000 },
  ])
    expect(() => check(altered)).toThrow();
  expect(() => check(tx, new URL(`${callback}&code=second`))).toThrow(
    /Ambiguous/,
  );
  expect(() =>
    check(tx, new URL("https://other.example/callback?code=x&state=state")),
  ).toThrow(/redirect/);
});

it("OIDC-NONCE: ambient verification returns claims and refuses a wrong nonce", async () => {
  const keys = await createTestSigningKey("ES256");
  const now = Math.floor(Date.now() / 1000);
  const token = await sign(keys, {
    sub: "user",
    iss: issuer,
    aud: "rp",
    nonce: "expected-nonce",
    iat: now,
    exp: now + 300,
  });
  const fetchImpl: typeof fetch = async () =>
    new Response(JSON.stringify(keys.jwks));
  const claims = await verifyBrowserIdTokenClaims({
    token,
    nonce: "expected-nonce",
    ...client,
    fetchImpl,
  });
  expect(claims.sub).toBe("user");
  expect(claims.iss).toBe(issuer);
  await expect(
    verifyBrowserIdToken({
      token,
      nonce: "other-nonce",
      ...client,
      fetchImpl,
    }),
  ).rejects.toThrow(/nonce/);
});

it("OIDC-RESTORE: restoration uses signed exp, not mutable JSON age", async () => {
  const keys = await createTestSigningKey("ES256");
  const now = Math.floor(Date.now() / 1000);
  const token = await sign(keys, {
    sub: "user",
    iss: issuer,
    aud: "rp",
    iat: now - 3600,
    exp: now + 3600,
  });
  const claims = await verifyRestoredBrowserIdToken({
    token,
    ...client,
    fetchImpl: async () => new Response(JSON.stringify(keys.jwks)),
  });
  expect(claims.sub).toBe("user");
  expect(claims.exp).toBe(now + 3600);
});
