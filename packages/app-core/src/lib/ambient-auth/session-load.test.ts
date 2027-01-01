/** @vitest-environment jsdom */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryStorage } from "../../test-host.js";
import {
  ambientAuthSeams,
  resetAmbientAuthSeams,
} from "../ambient-auth-seam.js";
import {
  type UpstreamIdentity,
  loadSession,
  originClientId,
  saveSession,
} from "../federation.js";
import {
  readStoredSessionSync,
  restoreAuthenticatedSession,
} from "../federation-restoration.js";
import { fenceLocalSignOut, isAutoAuthSuppressed } from "./generation.js";

const issuer = "https://idp.example";
const trust = { issuer, clientId: "spa", jwksUri: `${issuer}/jwks` };

function identity(upstreamId: "x" | "shoo"): UpstreamIdentity {
  const shipped = upstreamId === "shoo";
  const origin = shipped ? "https://shoo.dev" : trust.issuer;
  return {
    issuer: origin,
    upstreamId,
    idToken: shipped ? "token" : "a.b.c",
    pairwiseSub: shipped ? "pairwise-1" : "sub",
    audience: shipped ? originClientId() : trust.clientId,
    jwksUri: `${origin}/jwks`,
    expiresAt: Date.now() + 60_000,
  };
}

function encode<T>(value: T) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function withJwt(session: UpstreamIdentity, exp: number, name?: string) {
  const { issuer: iss, audience: aud } = session;
  const header = encode({ alg: "none", typ: "JWT" });
  const claims = encode({ iss, aud, sub: "jwt-sub", exp, name });
  return {
    ...session,
    idToken: `${header}.${claims}.sig`,
    expiresAt: Date.now() + 86_400_000,
  };
}

function mutated(session: UpstreamIdentity, exp: number) {
  return {
    ...withJwt(session, exp, "FromJwt"),
    pairwiseSub: "json-sub",
    name: "FromJson",
  };
}

// Install the real suppression fence as an ambient SSO installation would.
beforeEach(() => {
  ambientAuthSeams.autoAuthSuppressed = isAutoAuthSuppressed;
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
});
afterEach(resetAmbientAuthSeams);

describe("loadSession shipped path", () => {
  it("OIDC-CACHE: mutated JSON cannot authenticate a JWT session", () => {
    saveSession(
      mutated(identity("shoo"), Math.floor(Date.now() / 1000) + 3600),
    );
    expect(loadSession()?.pairwiseSub).toBe("jwt-sub");
    expect(loadSession()?.name).toBe("FromJwt");
  });

  it("OIDC-RESTORE: suppression wins over an unexpired stored session", () => {
    saveSession(identity("shoo"));
    fenceLocalSignOut();
    expect(loadSession()).toBeNull();
  });

  it("OIDC-TIME: JSON expiresAt cannot extend an expired JWT", () => {
    saveSession(withJwt(identity("shoo"), Math.floor(Date.now() / 1000) - 10));
    expect(loadSession()).toBeNull();
  });
});

describe("authenticated restoration", () => {
  it("OIDC-RESTORE: suppression wins over unexpired stored JSON", async () => {
    fenceLocalSignOut();
    const raw = JSON.stringify(identity("x"));
    const result = await restoreAuthenticatedSession(raw, trust, fetch);
    expect(result).toEqual({ kind: "rejected", reason: "suppressed" });
  });

  it("OIDC-CACHE: untrusted stored claims are not authenticated", async () => {
    const raw = JSON.stringify({
      issuer: "https://attacker.example",
      idToken: "a.b.c",
      audience: "spa",
      expiresAt: Date.now() + 60_000,
      verified: true,
      name: "Attacker",
    });
    const result = await restoreAuthenticatedSession(raw, trust, fetch);
    expect(result.kind).toBe("rejected");
  });

  it("OIDC-CACHE: JWT claims override mutated JSON name/sub/expiry", () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const raw = JSON.stringify(mutated(identity("x"), exp));
    const session = readStoredSessionSync(raw, (iss) => iss === issuer);
    expect(session?.pairwiseSub).toBe("jwt-sub");
    expect(session?.name).toBe("FromJwt");
    expect(session?.expiresAt).toBe(exp * 1000);
  });
});
