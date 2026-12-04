import { type KeyObject, createSign, generateKeyPairSync } from "node:crypto";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type JsonObject, overlapCast } from "@opensesame/os-domain";
import { DPOP_ALGS } from "@opensesame/policy";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOpenSesameProvider } from "../create-provider.js";

const SECRET = "s3cret";

let server: Server;
let issuer: string;

function b64url(value: JsonObject): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function signEs256(
  key: KeyObject,
  header: JsonObject,
  payload: JsonObject,
): string {
  const data = `${b64url(header)}.${b64url(payload)}`;
  const sig = createSign("SHA256").update(data).sign({
    key,
    dsaEncoding: "ieee-p1363",
  });
  return `${data}.${sig.toString("base64url")}`;
}

function es256Proof(
  key: KeyObject,
  jwk: JsonObject,
  htu: string,
  nonce?: string,
): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: JsonObject = {
    jti: `dpop-${now}-${Math.random().toString(16).slice(2)}`,
    htm: "POST",
    htu,
    iat: now,
  };
  if (nonce !== undefined) payload.nonce = nonce;
  return signEs256(key, { typ: "dpop+jwt", alg: "ES256", jwk }, payload);
}

function unsignedProof(alg: string, htu: string): string {
  const now = Math.floor(Date.now() / 1000);
  return `${b64url({ typ: "dpop+jwt", alg })}.${b64url({
    jti: `dpop-${alg}`,
    htm: "POST",
    htu,
    iat: now,
  })}.`;
}

async function postToken(htu: string, dpop: string, nonce?: string) {
  const headers: Record<string, string> = {
    "content-type": "application/x-www-form-urlencoded",
    authorization: `Basic ${Buffer.from(`svc:${SECRET}`).toString("base64")}`,
    dpop,
  };
  if (nonce !== undefined) headers["dpop-nonce"] = nonce;
  const res = await fetch(htu, {
    method: "POST",
    headers,
    body: new URLSearchParams({ grant_type: "client_credentials" }),
  });
  const json: JsonObject = overlapCast(await res.json());
  return {
    status: res.status,
    json,
    nonce: res.headers.get("dpop-nonce") ?? undefined,
  };
}

beforeAll(async () => {
  server = createServer();
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address: AddressInfo = overlapCast(server.address());
  issuer = `http://127.0.0.1:${address.port}`;
  const bundle = createOpenSesameProvider({
    issuer,
    processEnv: {},
    dpopAllowlist: DPOP_ALGS,
    clients: [
      {
        client_id: "svc",
        client_secret: SECRET,
        grant_types: ["client_credentials"],
        response_types: [],
        token_endpoint_auth_method: "client_secret_basic",
        subject_type: "pairwise",
      },
    ],
  });
  server.on("request", bundle.provider.callback());
  const dpopAlgs = bundle.configuration.enabledJWA?.dPoPSigningAlgValues ?? [];
  expect(dpopAlgs).toEqual([...DPOP_ALGS.algorithms()]);
  expect(dpopAlgs).not.toContain("none");
  expect(dpopAlgs).not.toContain("ML-DSA-65");
  expect(dpopAlgs).not.toContain("RS256");
});

afterAll(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
});

describe("DPoP alg allowlist", () => {
  it("advertises the allowlist and still signs ID tokens with RS256", async () => {
    const res = await fetch(`${issuer}/.well-known/openid-configuration`);
    const doc: JsonObject = overlapCast(await res.json());
    expect(doc.dpop_signing_alg_values_supported).toEqual([
      ...DPOP_ALGS.algorithms(),
    ]);
    expect(doc.id_token_signing_alg_values_supported).toEqual(
      expect.arrayContaining(["RS256"]),
    );
  });

  it("accepts an ES256 DPoP proof and rejects none, unknown, and RS256", async () => {
    const htu = `${issuer}/token`;
    const { privateKey, publicKey } = generateKeyPairSync("ec", {
      namedCurve: "prime256v1",
    });
    const exported = publicKey.export({ format: "jwk" });
    if (
      exported.kty === undefined ||
      exported.crv === undefined ||
      exported.x === undefined ||
      exported.y === undefined
    ) {
      throw new Error("P-256 public JWK is incomplete");
    }
    const jwk: JsonObject = {
      kty: exported.kty,
      crv: exported.crv,
      x: exported.x,
      y: exported.y,
    };
    let proof = es256Proof(privateKey, jwk, htu);
    let accepted = await postToken(htu, proof);
    if (accepted.status !== 200 && accepted.nonce !== undefined) {
      proof = es256Proof(privateKey, jwk, htu, accepted.nonce);
      accepted = await postToken(htu, proof, accepted.nonce);
    }
    expect(accepted.status).toBe(200);
    expect(accepted.json.token_type).toBe("DPoP");
    expect(accepted.json.access_token).toEqual(expect.any(String));

    for (const alg of ["none", "ML-DSA-65"]) {
      const rejected = await postToken(htu, unsignedProof(alg, htu));
      expect(rejected.status).toBeGreaterThanOrEqual(400);
      expect(rejected.json.access_token).toBeUndefined();
    }

    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const rsaJwk = rsa.publicKey.export({ format: "jwk" });
    if (
      rsaJwk.kty === undefined ||
      rsaJwk.n === undefined ||
      rsaJwk.e === undefined
    ) {
      throw new Error("RSA public JWK is incomplete");
    }
    const rsaHeader = b64url({
      typ: "dpop+jwt",
      alg: "RS256",
      jwk: { kty: rsaJwk.kty, n: rsaJwk.n, e: rsaJwk.e },
    });
    const now = Math.floor(Date.now() / 1000);
    const rsaBody = b64url({
      jti: "dpop-rs",
      htm: "POST",
      htu,
      iat: now,
    });
    const rsaData = `${rsaHeader}.${rsaBody}`;
    const rsaSig = createSign("RSA-SHA256")
      .update(rsaData)
      .sign(rsa.privateKey);
    const rs256 = await postToken(
      htu,
      `${rsaData}.${rsaSig.toString("base64url")}`,
    );
    expect(rs256.status).toBeGreaterThanOrEqual(400);
    expect(rs256.json.access_token).toBeUndefined();
  });
});
