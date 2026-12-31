import { createHmac } from "node:crypto";
import { overlapCast } from "@opensesame/os-domain";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createControlPlane } from "../create-app.js";
import { base32Encode } from "../routes/mfa.js";
import {
  createTestControlPlane,
  provisional,
} from "./control-plane-fixture.js";
import { baseTestConfig as testConfig } from "./organization-tenant-fixture.js";

/**
 * Behaviour: a person enrols TOTP, their authenticator app reads the QR, and
 * the code it shows them is accepted.
 *
 * Given/When/Then without a second framework — same decision as
 * apps/pages guest-login and the ceremony journeys.
 *
 * This is the test that would have caught the hex-secret bug. The unit tests
 * around it check that base32 encoding is correct; this one checks the thing
 * the user actually cares about, by doing what a real authenticator does:
 * take only the otpauth:// URI, base32-decode its `secret`, derive a code from
 * that key alone, and submit it. Any encoding the server publishes that its
 * own verifier does not expect fails here, whatever the encoder does in
 * isolation.
 */

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Independent decoder: the test must not reuse the implementation's tables. */
function base32Decode(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of text) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index < 0) throw new Error(`not base32: ${char}`);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function authenticatorReadsSecret(base32: string) {
  return base32Decode(base32.replace(/=+$/u, "").toUpperCase());
}

/** RFC 6238, as an authenticator app computes it: 30s step, 6 digits. */
function authenticatorShowsCode(key: Buffer, at = Date.now()): string {
  const counter = Math.floor(at / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac("sha1", key).update(buf).digest();
  const offset = (hmac.at(-1) ?? 0) & 0x0f;
  const bin = hmac.readUInt32BE(offset) & 0x7fffffff;
  return (bin % 10 ** 6).toString().padStart(6, "0");
}

describe("TOTP enrolment journey", () => {
  it("Given a principal enrolling TOTP, When their authenticator reads the QR, Then the code it shows is accepted", async () => {
    // Given — a signed-in principal on a deployment with dev MFA available.
    const { app } = createControlPlane({ config: testConfig() });
    const provisionalRes = await app.request("/v1/principals/provisional", {
      method: "POST",
    });
    expect(provisionalRes.status).toBe(201);
    const owner = overlapCast(await provisionalRes.json());
    const auth = { authorization: `Bearer ${owner.accessToken}` };

    // When — they enrol, and their authenticator scans the published URI.
    // It is given nothing else: no response field, no server-side state.
    const enrollRes = await app.request("/v1/mfa/totp/enroll", {
      method: "POST",
      headers: auth,
    });
    expect(enrollRes.status).toBe(200);
    const enrolled = overlapCast(await enrollRes.json());

    const scanned = new URL(
      String(enrolled.otpauthUrl).replace("otpauth://", "https://"),
    ).searchParams.get("secret");
    expect(scanned).toBeTruthy();

    const key = authenticatorReadsSecret(String(scanned));
    const code = authenticatorShowsCode(key);

    // Then — the six digits on their phone verify against the server.
    const verifyRes = await app.request("/v1/mfa/totp/verify", {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ code }),
    });
    expect(verifyRes.status).toBe(200);
    expect(overlapCast(await verifyRes.json()).ok).toBe(true);
  });

  it("Given an enrolled principal, When a code from a different key is submitted, Then it is refused", async () => {
    // Given — an enrolled principal.
    const { app } = createControlPlane({ config: testConfig() });
    const provisionalRes = await app.request("/v1/principals/provisional", {
      method: "POST",
    });
    const owner = overlapCast(await provisionalRes.json());
    const auth = { authorization: `Bearer ${owner.accessToken}` };
    await app.request("/v1/mfa/totp/enroll", { method: "POST", headers: auth });

    // When — a code derived from unrelated key material is presented. This is
    // what the user saw before the enrolment URI published base32: a
    // well-formed six-digit code from the wrong key.
    const code = authenticatorShowsCode(Buffer.alloc(20, 0x42));

    // Then — the server refuses it rather than accepting a plausible shape.
    const verifyRes = await app.request("/v1/mfa/totp/verify", {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ code }),
    });
    expect(verifyRes.status).toBe(401);
    expect(overlapCast(await verifyRes.json()).ok).toBe(false);
  });
});

describe("base32Encode", () => {
  // RFC 4648 §10 test vectors, padding stripped (the Key URI Format is unpadded).
  it.each([
    ["", ""],
    ["f", "MY"],
    ["fo", "MZXQ"],
    ["foo", "MZXW6"],
    ["foob", "MZXW6YQ"],
    ["fooba", "MZXW6YTB"],
    ["foobar", "MZXW6YTBOI"],
  ])("encodes %j as %j", (input, expected) => {
    expect(base32Encode(Buffer.from(input, "utf8"))).toBe(expected);
  });

  it("round-trips arbitrary byte strings", () => {
    for (let length = 0; length <= 32; length += 1) {
      const bytes = Buffer.from(
        Array.from({ length }, (_unused, index) => (index * 37 + 11) % 256),
      );
      expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
    }
  });

  it("round-trips arbitrary byte strings (property)", () => {
    // The vector cases above pin the encoding; this covers the lengths and
    // bit-boundary alignments no hand-written fixture enumerates.
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 128 }), (bytes) => {
        const encoded = base32Encode(bytes);
        expect(encoded).toMatch(/^[A-Z2-7]*$/u);
        expect(base32Decode(encoded)).toEqual(Buffer.from(bytes));
      }),
    );
  });

  it("emits only RFC 4648 alphabet characters", () => {
    const bytes = Buffer.from(
      Array.from({ length: 20 }, (_unused, index) => (index * 91) % 256),
    );
    expect(base32Encode(bytes)).toMatch(/^[A-Z2-7]+$/u);
  });
});

describe("TOTP enrollment URI", () => {
  it("publishes the secret as base32 that decodes to the stored key", async () => {
    const { app, ctx } = createTestControlPlane();
    const owner = await provisional(app);

    const res = await app.request("/v1/mfa/totp/enroll", {
      method: "POST",
      headers: { authorization: `Bearer ${owner.accessToken}` },
    });
    expect(res.status).toBe(200);
    const body = overlapCast(await res.json());

    const secretParam = new URL(
      String(body.otpauthUrl).replace("otpauth://", "https://"),
    ).searchParams.get("secret");
    expect(secretParam).toBeTruthy();

    // Authenticator apps base32-decode this parameter verbatim. It must yield
    // exactly the bytes the verify path checks against, or every code mismatches.
    const stored = Buffer.from(String(body.secret), "base64");
    expect(base32Decode(String(secretParam))).toEqual(stored);
    expect(secretParam).toMatch(/^[A-Z2-7]+$/u);

    // The same bytes are what the server retained for verification.
    const principalId = String(owner.principalId ?? owner.id);
    const retained = await ctx.stores.totpSecrets.get(principalId);
    if (retained) {
      expect(Buffer.from(retained, "base64")).toEqual(stored);
    }
  });
});
