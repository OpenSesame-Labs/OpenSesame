import {
  type BoundaryValue,
  type JsonObject,
  overlapCast,
} from "@opensesame/os-domain";
import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { ready } from "./harness.fixtures.test-support.js";
import {
  OPENAI,
  expectRefused,
  makeProof,
  newSigner,
} from "./harness.test-support.js";

describe("proof of possession on a call", () => {
  async function bound() {
    const r = await ready();
    const url = `${OPENAI.baseUrl}/chat/completions`;
    const proof = (
      options: Partial<Parameters<typeof makeProof>[1]> = {},
      who = r.signer,
    ) =>
      makeProof(who, {
        htm: "POST",
        htu: url,
        token: r.token,
        now: r.h.clock.now,
        ...options,
      });
    const send = (p: string | null, body: BoundaryValue = r.h.chat()) =>
      r.h.call(r.token, null, { body, proof: p });
    const refused = (
      value: string | null,
      reason: string,
      body?: BoundaryValue,
    ) => expectRefused(send(value, body), "invalid_dpop_proof", reason);
    const rejectProof = async (
      options: Parameters<typeof proof>[0],
      reason: string,
    ) => refused(await proof(options), reason);
    return { ...r, proof, send, url, refused, rejectProof };
  }

  it("accepts a good proof once, and refuses it the second time", async () => {
    const { send, proof, refused } = await bound();
    const p = await proof();
    await expect(send(p)).resolves.toBeDefined();
    await refused(p, "dpop.replay");
  });

  it("requires a proof from a bound key, and the right key's", async () => {
    const { proof, refused } = await bound();
    await refused(null, "dpop.required");
    await refused(await proof({}, await newSigner()), "dpop.key_mismatch");
  });

  it("holds the proof to this method, this URL and this key", async () => {
    const { token, send, proof, rejectProof } = await bound();
    await rejectProof({ htm: "GET" }, "dpop.htm");
    await rejectProof({ htu: `${OPENAI.baseUrl}/models` }, "dpop.htu");
    await rejectProof(
      { htu: "https://api.anthropic.com/v1/chat/completions" },
      "dpop.htu",
    );
    await rejectProof({ token: `osk_${"B".repeat(43)}` }, "dpop.ath");
    await rejectProof({ ath: null }, "dpop.ath");
    await rejectProof({ ath: token }, "dpop.ath");
    // the query string is not part of what a proof binds (RFC 9449 §4.2)
    await expect(
      send(await proof({ htu: `${OPENAI.baseUrl}/chat/completions?x=1` })),
    ).resolves.toBeDefined();
  });

  it("holds the proof to the moment", async () => {
    const { h, send, proof, rejectProof } = await bound();
    await rejectProof(
      { iat: Math.floor(h.clock.now / 1000) - 301 },
      "dpop.iat",
    );
    await rejectProof({ iat: Math.floor(h.clock.now / 1000) + 61 }, "dpop.iat");
    await rejectProof({ claims: { iat: 1.5 } }, "dpop.iat");
    await rejectProof({ claims: { iat: "now" } }, "dpop.iat");
    await expect(
      send(await proof({ iat: Math.floor(h.clock.now / 1000) - 299 })),
    ).resolves.toBeDefined();
  });

  it("refuses a proof that is not the kind it must be", async () => {
    const { h, signer, url, refused, rejectProof } = await bound();
    await rejectProof({ typ: "JWT" }, "dpop.typ");
    // `none` has an empty signature, and a symmetric alg is not a proof of a key
    const unsigned = (header: JsonObject, claims: JsonObject) =>
      [header, claims]
        .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
        .join(".");
    await refused(
      `${unsigned({ alg: "none", typ: "dpop+jwt" }, {})}.`,
      "dpop.shape",
    );
    const hs256 = await new SignJWT({
      jti: "x".repeat(20),
      htm: "POST",
      htu: url,
      iat: Math.floor(h.clock.now / 1000),
    })
      .setProtectedHeader({ alg: "HS256", typ: "dpop+jwt", jwk: signer.jwk })
      .sign(new TextEncoder().encode("secret-secret-secret-secret-secret!"));
    await refused(hs256, "dpop.alg");
    await rejectProof({ jti: "short" }, "dpop.jti");
    await rejectProof({ jti: "x".repeat(200) }, "dpop.jti");
    // a proof that is not even a string: only the runtime can tell
    const notAString: string = overlapCast(42);
    for (const bad of [
      null,
      "",
      "abc",
      "a.b",
      "a.b.c.d",
      `${"a".repeat(5000)}.b.c`,
      "a b.c.d",
      notAString,
    ]) {
      await refused(bad, bad === null ? "dpop.required" : "dpop.shape");
    }
  });

  it("refuses a proof whose key carries anything but a public P-256 key", async () => {
    const { signer, rejectProof } = await bound();
    await rejectProof(
      { header: { jwk: { ...signer.jwk, d: "AAAA" } } },
      "dpop.jwk_members",
    );
    await rejectProof(
      { header: { jwk: { ...signer.jwk, kid: "x" } } },
      "dpop.jwk_members",
    );
    await rejectProof(
      { header: { jwk: { ...signer.jwk, crv: "P-384" } } },
      "dpop.jwk_type",
    );
    await rejectProof(
      { header: { jwk: { kty: "oct", k: "AAAA" } } },
      "dpop.jwk_members",
    );
  });

  it("refuses a proof whose signature or payload was touched", async () => {
    const { proof, refused } = await bound();
    const good = await proof();
    const [h, p, s] = good.split(".");
    const forged = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(p ?? "", "base64url").toString()),
        htm: "POST",
        jti: "forged-jti-0123456789",
      }),
    ).toString("base64url");
    await refused(`${h}.${forged}.${s}`, "dpop.signature");
    await refused(
      `${h}.${p}.${"A".repeat((s ?? "").length)}`,
      "dpop.signature",
    );
  });

  it("tells a thief with only the key nothing about what the key would allow", async () => {
    const { h, proof, refused } = await bound();
    const thief = await newSigner();
    // an out-of-policy request, with the wrong key: the answer is about the proof, never the policy
    const bad = h.chat({ model: "gpt-4", max_tokens: 999_999 });
    await refused(await proof({}, thief), "dpop.key_mismatch", bad);
    await refused(null, "dpop.required", bad);
  });

  it("does not spend a proof it refused", async () => {
    const { send, proof } = await bound();
    const good = await proof();
    // refused for a body it was never meant to cover; a later, valid use of the same proof still works
    await expectRefused(
      send(good, { model: "gpt-4o" }),
      "invalid_request",
      "body.messages",
    );
    await expect(send(good)).resolves.toBeDefined();
  });
});
