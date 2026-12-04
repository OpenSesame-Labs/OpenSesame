import { describe, expect, it } from "vitest";
import {
  DPOP_ALGS,
  IDENTITY_JWT_ALGS,
  ID_JAG_ALGS,
  JoseAlgRejected,
  SERVICE_ASSERTION_ALGS,
  SIOP_ID_TOKEN_ALGS,
  admitJoseAlg,
  dpopSigningAlgValues,
  joseAlgAllowlist,
  parseJoseAlgAllowlist,
} from "../jose-allowlist.js";

describe("JoseAlgAllowlist", () => {
  it("permits the algorithms each preset already verifies", () => {
    expect(DPOP_ALGS.algorithms()).toEqual(["ES256", "Ed25519", "EdDSA"]);
    expect(IDENTITY_JWT_ALGS.algorithms()).toEqual(["RS256", "ES256"]);
    expect(ID_JAG_ALGS.algorithms()).toEqual(["ES256", "RS256", "PS256"]);
    expect(SERVICE_ASSERTION_ALGS.algorithms()).toEqual(["ES256", "RS256"]);
    expect(SIOP_ID_TOKEN_ALGS.algorithms()).toEqual(["ES256"]);
    expect(IDENTITY_JWT_ALGS.permits("ES256")).toBe(true);
    expect(IDENTITY_JWT_ALGS.permits("RS256")).toBe(true);
    expect(DPOP_ALGS.permits("EdDSA")).toBe(true);
    expect(DPOP_ALGS.permits("Ed25519")).toBe(true);
  });

  it("collapses duplicates and returns a copy", () => {
    const allowlist = joseAlgAllowlist(["ES256", "ES256", "RS256"]);
    const copy = allowlist.algorithms() as string[];
    copy.push("PS256");
    expect(allowlist.algorithms()).toEqual(["ES256", "RS256"]);
  });

  it("rejects none, empty, and unknown names at construction", () => {
    expect(() => parseJoseAlgAllowlist(["none"])).toThrow(JoseAlgRejected);
    expect(() => parseJoseAlgAllowlist([])).toThrow(JoseAlgRejected);
    expect(() => joseAlgAllowlist([])).toThrow(JoseAlgRejected);
    expect(() => parseJoseAlgAllowlist(["ES256", "none"])).toThrow(
      JoseAlgRejected,
    );
    expect(() => parseJoseAlgAllowlist(["ES384"])).toThrow(JoseAlgRejected);
    expect(() => parseJoseAlgAllowlist(["ML-DSA-65"])).toThrow(JoseAlgRejected);
    expect(() => parseJoseAlgAllowlist(["none"])).toThrow(
      /JOSE alg "none" is not an allowlist member/,
    );
  });

  it("does not permit none, a missing name, or an unknown name", () => {
    expect(IDENTITY_JWT_ALGS.permits("none")).toBe(false);
    expect(IDENTITY_JWT_ALGS.permits(undefined)).toBe(false);
    expect(IDENTITY_JWT_ALGS.permits(null)).toBe(false);
    expect(IDENTITY_JWT_ALGS.permits("")).toBe(false);
    expect(IDENTITY_JWT_ALGS.permits("ML-DSA-65")).toBe(false);
    expect(IDENTITY_JWT_ALGS.permits("ES384")).toBe(false);
    expect(IDENTITY_JWT_ALGS.permits("HS256")).toBe(false);
  });

  it("admits only a member and names why the others fail", () => {
    expect(admitJoseAlg("ES256", IDENTITY_JWT_ALGS)).toEqual({
      ok: true,
      alg: "ES256",
    });
    expect(admitJoseAlg("none", IDENTITY_JWT_ALGS)).toEqual({
      ok: false,
      reason: "none",
    });
    expect(admitJoseAlg(undefined, IDENTITY_JWT_ALGS)).toEqual({
      ok: false,
      reason: "empty",
    });
    expect(admitJoseAlg("", SIOP_ID_TOKEN_ALGS)).toEqual({
      ok: false,
      reason: "empty",
    });
    expect(admitJoseAlg("ES384", IDENTITY_JWT_ALGS)).toEqual({
      ok: false,
      reason: "unknown",
    });
    expect(admitJoseAlg("ML-DSA-65", DPOP_ALGS)).toEqual({
      ok: false,
      reason: "unknown",
    });
    expect(admitJoseAlg("RS256", SIOP_ID_TOKEN_ALGS)).toEqual({
      ok: false,
      reason: "unknown",
    });
  });

  it("pins DPoP signing algs to the intersection with the DPoP preset", () => {
    expect(dpopSigningAlgValues(DPOP_ALGS)).toEqual([
      "ES256",
      "Ed25519",
      "EdDSA",
    ]);
    expect(dpopSigningAlgValues(IDENTITY_JWT_ALGS)).toEqual(["ES256"]);
    expect(() => dpopSigningAlgValues(joseAlgAllowlist(["RS256"]))).toThrow(
      JoseAlgRejected,
    );
  });
});
