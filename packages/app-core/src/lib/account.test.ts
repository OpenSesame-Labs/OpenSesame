/** @vitest-environment jsdom */
/**
 * Who this device is signed in as, folded from the upstream assertion and the
 * Identity session into one display model — and never a raw subject.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryStorage } from "../test-host.js";
import { describeAccount, personGlyphId } from "./account.js";
import { type UpstreamIdentity, federationSeams } from "./federation.js";
import { type IdentitySession, identitySeams } from "./identity.js";

const originalIdentity = { ...identitySeams };
const originalFederation = { ...federationSeams };

let identity: UpstreamIdentity | null = null;
let session: IdentitySession | null = null;

const SHOO: UpstreamIdentity = {
  issuer: "https://shoo.dev",
  upstreamId: "shoo",
  idToken: "x.y.z",
  pairwiseSub: "ps_FpbWr3dA8kM_opaque",
  audience: "origin:http://localhost:3000",
  jwksUri: "https://shoo.dev/.well-known/jwks.json",
  expiresAt: Date.now() + 60_000,
};

beforeEach(() => {
  identity = null;
  session = null;
  vi.stubGlobal("sessionStorage", memoryStorage());
  vi.stubGlobal("localStorage", memoryStorage());
  federationSeams.loadSession = () => identity;
  identitySeams.currentSession = () => session;
  identitySeams.identityBase = () => "http://127.0.0.1:18788";
});

afterEach(() => {
  Object.assign(identitySeams, originalIdentity);
  Object.assign(federationSeams, originalFederation);
});

describe("describeAccount", () => {
  it("is nobody when nothing is signed in", () => {
    expect(describeAccount()).toBeNull();
  });

  it("is a guest when only a provisional principal exists", () => {
    session = {
      principalId: "prn_00008f3c",
      accessToken: "pst",
      issuerOrigin: "http://127.0.0.1:18788",
    };
    const account = describeAccount();
    expect(account?.guest).toBe(true);
    expect(account?.providerId).toBeNull();
    expect(account?.detail).toBe("prn · 8f3c · provisional");
    // Describing must not mint — no principal yet means the generic slug.
    expect(account?.name).toBe("guest");
  });

  it("names a Google account through shoo.dev without leaking the subject", () => {
    identity = SHOO;
    const account = describeAccount();
    expect(account).toEqual({
      name: "Google account",
      detail: "via shoo.dev",
      providerId: "google",
      guest: false,
    });
    expect(JSON.stringify(account)).not.toContain("ps_");
  });

  it("prefers a name, then an address, when the person consented to PII", () => {
    identity = { ...SHOO, email: "sam@acme.com" };
    expect(describeAccount()?.name).toBe("sam@acme.com");
    identity = { ...SHOO, email: "sam@acme.com", name: "Sam" };
    expect(describeAccount()?.name).toBe("Sam");
  });

  it("adds the principal's tail beside the way in", () => {
    identity = SHOO;
    session = {
      principalId: "prn_00008f3c",
      accessToken: "pst",
      issuerOrigin: "http://127.0.0.1:18788",
    };
    expect(describeAccount()?.detail).toBe("via shoo.dev · prn · 8f3c");
  });

  it("calls a brokered Identity API sign-in an OpenSesame account", () => {
    identity = {
      ...SHOO,
      issuer: "http://127.0.0.1:18788",
      upstreamId: "brokered",
    };
    expect(describeAccount()?.name).toBe("OpenSesame account");
    expect(describeAccount()?.detail).toBe("via 127.0.0.1:18788");
  });
});

describe("personGlyphId — one person, one face (ADR 0164)", () => {
  const PRINCIPAL: IdentitySession = {
    principalId: "prn_00008f3c",
    accessToken: "pst",
    issuerOrigin: "http://127.0.0.1:18788",
  };

  it("is the federated subject, whether or not an Identity session is up", () => {
    identity = { ...SHOO };
    const without = personGlyphId(null);
    session = PRINCIPAL;
    const withSession = personGlyphId(session);
    expect(without).toBe("ps_FpbWr3dA8kM_opaque");
    expect(withSession).toBe(without);
  });

  it("does not move when the assertion gains or loses a name or an address", () => {
    identity = { ...SHOO };
    const bare = personGlyphId(null);
    identity = { ...SHOO, name: "Ada Lovelace", email: "ada@example.test" };
    expect(personGlyphId(null)).toBe(bare);
  });

  it("is the guest principal while nobody vouches, and `guest` with nothing at all", () => {
    session = PRINCIPAL;
    expect(personGlyphId(session)).toBe("prn_00008f3c");
    session = null;
    expect(personGlyphId(null)).toBe("guest");
  });
});
