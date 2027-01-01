import { describe, expect, it } from "vitest";
import {
  PAYMENT_APPROVAL_DIGEST_FIELD_ORDER,
  PAYMENT_APPROVAL_DIGEST_VERSION,
  type PaymentApprovalDigestField,
  type PaymentApprovalIntent,
} from "./digest.js";
import {
  buildPaymentApprovalDigest,
  generatePaymentApprovalKeyPair,
  signPaymentApprovalDigest,
  verifyDigestBoundApproval,
} from "./index.js";
import {
  type DigestBoundPaymentProof,
  signDigestWithEphemeralP256,
} from "./verify.js";

function intent(
  overrides: Partial<PaymentApprovalIntent> = {},
): PaymentApprovalIntent {
  return {
    currency: "USD",
    amount: "42.00",
    recipient: "Example Vendor",
    assetNetwork: "eip155:1",
    assetId: "0xtoken",
    maxFee: "1.00",
    validFrom: "2026-01-01T00:00:00.000Z",
    validUntil: "2026-12-31T00:00:00.000Z",
    policyVersion: "1",
    allocationRef: "alloc-root",
    effectiveEnforcement: "independent_execution",
    ...overrides,
  };
}

const TAMPER = {
  currency: "EUR",
  amount: "42.01",
  recipient: "Evil Corp",
  assetNetwork: "eip155:31337",
  assetId: "0xother",
  maxFee: "9.00",
  validFrom: "2026-06-01T00:00:00.000Z",
  validUntil: "2027-01-01T00:00:00.000Z",
  policyVersion: "2",
  allocationRef: "alloc-other",
  effectiveEnforcement: "local_approval",
} satisfies Record<PaymentApprovalDigestField, string>;

function digest(overrides?: Partial<PaymentApprovalIntent>) {
  return buildPaymentApprovalDigest(intent(overrides));
}

describe("buildPaymentApprovalDigest", () => {
  it("returns a stable 64-char lowercase hex digest", () => {
    const a = digest();
    const b = digest();
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(PAYMENT_APPROVAL_DIGEST_VERSION).toBe(2);
  });

  it.each(PAYMENT_APPROVAL_DIGEST_FIELD_ORDER)(
    "changes when %s is tampered",
    (field) => {
      const honest = digest();
      const tampered = digest({ [field]: TAMPER[field] });
      expect(tampered).not.toBe(honest);
    },
  );

  it("does not collide when text moves across a field boundary", () => {
    const a = digest({ amount: "1", recipient: "00Vendor" });
    const b = digest({ amount: "100", recipient: "Vendor" });
    expect(a).not.toBe(b);
  });
});

describe("@opensesame/wallet-consent exports", () => {
  it("exposes digest build and cryptographic verify", async () => {
    const expectedDigest = digest({
      amount: "1.00",
      recipient: "A",
      maxFee: "0",
      effectiveEnforcement: "local_approval",
    });
    const forged = await verifyDigestBoundApproval({
      expectedDigest,
      proof: { boundDigest: expectedDigest, mechanism: "webauthn" },
      trustedKeys: [],
    });
    expect(forged.ok).toBe(false);
    const keys = generatePaymentApprovalKeyPair();
    expect(
      await verifyDigestBoundApproval({
        expectedDigest,
        proof: signedProof(expectedDigest, keys),
        trustedKeys: [keys.publicKeySpki],
      }),
    ).toEqual({ ok: true, verifiedMechanism: "es256" });
  });
});

function localDigest(amount: string) {
  return digest({
    amount,
    recipient: "Merchant",
    maxFee: "0",
    effectiveEnforcement: "local_approval",
  });
}
const DIGEST = localDigest("10.00");
const ENROLLED = generatePaymentApprovalKeyPair();
const TRUSTED = [ENROLLED.publicKeySpki];

function signedProof(digest: string, keys = ENROLLED) {
  return {
    boundDigest: digest,
    verifiedBytes: signPaymentApprovalDigest(digest, keys.privateKeyPkcs8),
    publicKeySpki: keys.publicKeySpki,
  };
}

function verify(proof: DigestBoundPaymentProof, trustedKeys = TRUSTED) {
  return verifyDigestBoundApproval({
    expectedDigest: DIGEST,
    trustedKeys,
    proof,
  });
}

describe("verifyDigestBoundApproval", () => {
  it("admits a matching digest with a verified ES256 signature", async () => {
    expect(
      await verify({ ...signedProof(DIGEST), mechanism: "webauthn" }),
    ).toEqual({ ok: true, verifiedMechanism: "es256" });
  });

  it("rejects forged mechanism:webauthn without verified bytes", async () => {
    expect(
      await verify({ boundDigest: DIGEST, mechanism: "webauthn" }),
    ).toEqual({ ok: false, reason: "unverified_assurance" });
  });

  it("rejects dummy bytes that are not a signature", async () => {
    expect(
      await verify({
        boundDigest: DIGEST,
        verifiedBytes: new Uint8Array([1, 2, 3]),
        publicKeySpki: ENROLLED.publicKeySpki,
      }),
    ).toEqual({ ok: false, reason: "signature_invalid" });
  });

  it("rejects digest mismatch", async () => {
    const tampered = localDigest("999.00");
    expect(await verify(signedProof(tampered))).toEqual({
      ok: false,
      reason: "digest_mismatch",
    });
  });

  it("refuses a proof naming a key that is not enrolled", async () => {
    const proof = signedProof(DIGEST);
    const other = generatePaymentApprovalKeyPair();
    expect(
      await verify({ ...proof, publicKeySpki: other.publicKeySpki }),
    ).toEqual({ ok: false, reason: "key_not_enrolled" });
  });

  it("refuses an approval self-signed with an ephemeral key", async () => {
    const selfSigned = await signDigestWithEphemeralP256(DIGEST);
    expect(await verify({ boundDigest: DIGEST, ...selfSigned })).toEqual({
      ok: false,
      reason: "key_not_enrolled",
    });
    // Same signature with the key hint stripped: checked only against the
    // enrolled key, which did not sign it.
    expect(
      await verify({
        boundDigest: DIGEST,
        verifiedBytes: selfSigned.verifiedBytes,
      }),
    ).toEqual({ ok: false, reason: "signature_invalid" });
  });

  it("refuses everything when nothing is enrolled", async () => {
    expect(await verify(signedProof(DIGEST), [])).toEqual({
      ok: false,
      reason: "key_not_enrolled",
    });
  });

  it("verifies against the enrolled key when the proof omits a hint", async () => {
    const { publicKeySpki: _hint, ...bare } = signedProof(DIGEST);
    const other = generatePaymentApprovalKeyPair();
    expect(
      await verify(bare, [other.publicKeySpki, ENROLLED.publicKeySpki]),
    ).toEqual({ ok: true, verifiedMechanism: "es256" });
  });

  it("rejects a bare digest match with no bytes", async () => {
    expect(await verify({ boundDigest: DIGEST })).toEqual({
      ok: false,
      reason: "missing_verified_bytes",
    });
  });
});
