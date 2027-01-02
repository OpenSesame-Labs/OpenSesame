/** @vitest-environment jsdom */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryStorage } from "../../test-host.js";
import {
  ambientAuthSeams,
  resetAmbientAuthSeams,
} from "../ambient-auth-seam.js";
import { readAuthOutcome } from "../auth-outcome.js";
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
import {
  type VaultNamespaceState,
  ambientAdmissionSeams,
} from "./admission.js";
import {
  clearAutoAuthSuppression,
  fenceLocalSignOut,
  isAutoAuthSuppressed,
} from "./generation.js";
import { providerConnectionKey } from "./provider.js";
import { ambientReturnSeams, applyAmbientReturn } from "./return-path.js";

const shoo = "https://shoo.dev";
const issuer = "https://idp.example";
const clientId = "spa";
const trust = { issuer, clientId, jwksUri: `${issuer}/jwks` };
const key = providerConnectionKey({ protocol: "oidc", issuer: shoo, clientId });
const now = () => Math.floor(Date.now() / 1000);

function stored(
  upstreamId: "shoo" | "x" = "shoo",
  pairwiseSub = "pairwise-1",
  iss = shoo,
): UpstreamIdentity {
  const external = upstreamId === "x";
  return {
    upstreamId,
    issuer: iss,
    pairwiseSub,
    idToken: external ? "a.b.c" : "token",
    audience: external ? clientId : originClientId(),
    jwksUri: `${iss}/jwks`,
    expiresAt: Date.now() + 60_000,
  };
}
const profile = { email: "user@example.com", name: "Pat", upstreamId: key };
function identity(sub: string, issuer = shoo) {
  return { ...stored("shoo", sub, issuer), ...profile };
}
const configured = () => stored("x", "sub", issuer);

function completed(sub = "sso-sub", issuer = shoo) {
  const iat = now();
  const policyRevision = "rev1";
  const intent = {
    kind: "ambient" as const,
    policyRevision,
    selectedProviderKey: key,
  };
  const claims = { iss: issuer, sub, aud: clientId, exp: iat + 60, iat };
  const transaction = { transactionId: "tx1", generation: 0, policyRevision };
  const user = identity(sub, issuer);
  return { identity: user, intent, claims, ...transaction };
}

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("sessionStorage", memoryStorage());
});
afterEach(() => {
  resetAmbientAuthSeams();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("applyAmbientReturn", () => {
  const empty = { status: "empty", guest: false } as const;
  function setVault(vault: VaultNamespaceState = empty) {
    vi.spyOn(ambientReturnSeams, "vault").mockReturnValue(vault);
  }
  async function refused(result = completed()) {
    const save = vi.spyOn(ambientAdmissionSeams, "saveIdentity");
    save.mockImplementation(() => {});
    await applyAmbientReturn(result);
    expect(save).not.toHaveBeenCalled();
    const kind = readAuthOutcome()?.kind;
    expect(kind).not.toBe("authenticated");
    return kind;
  }

  it("ID-COOKIE: external subject is saved; cookie principal is not linked", async () => {
    saveSession(identity("cookie-sub"));
    setVault();
    await applyAmbientReturn(completed());
    expect(loadSession()?.pairwiseSub).toBe("sso-sub");
    expect(loadSession()?.pairwiseSub).not.toBe("cookie-sub");
    expect(readAuthOutcome()?.kind).toBe("authenticated");
  });

  it("ID-SAMEEMAIL: different issuer/subject is not merged onto the open vault", async () => {
    saveSession(identity("open-sub"));
    setVault({ status: "unlocked", guest: false, pairwiseSub: "open-sub" });
    const other = completed("other-sub", "https://other.example");
    expect(await refused(other)).toBe("error");
  });

  it("guest_open does not store an authenticated outcome", async () => {
    setVault({ status: "unlocked", guest: true, pairwiseSub: "guest-sub" });
    expect(await refused()).toBe("error");
  });

  it("stale generation after sign-out is not authenticated", async () => {
    setVault();
    fenceLocalSignOut();
    await refused();
  });

  it("LIFE-LOGOUT: sign-out during save leaves no loadable session after suppression lifts", async () => {
    setVault();
    vi.spyOn(ambientAdmissionSeams, "saveIdentity").mockImplementation((id) => {
      fenceLocalSignOut();
      saveSession(id);
    });
    await applyAmbientReturn(completed());
    expect(readAuthOutcome()?.kind).not.toBe("authenticated");
    clearAutoAuthSuppression();
    expect(loadSession()).toBeNull();
  });
});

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

function suppressAfterLogout() {
  ambientAuthSeams.autoAuthSuppressed = isAutoAuthSuppressed;
}
function expectJwtClaims(session: UpstreamIdentity | null) {
  expect(session?.pairwiseSub).toBe("jwt-sub");
  expect(session?.name).toBe("FromJwt");
}

describe("loadSession shipped path", () => {
  beforeEach(suppressAfterLogout);
  it("OIDC-CACHE: mutated JSON cannot authenticate a JWT session", () => {
    saveSession(mutated(stored(), now() + 3600));
    expectJwtClaims(loadSession());
  });

  it("OIDC-RESTORE: suppression wins over an unexpired stored session", () => {
    saveSession(stored());
    fenceLocalSignOut();
    expect(loadSession()).toBeNull();
  });

  it("OIDC-TIME: JSON expiresAt cannot extend an expired JWT", () => {
    saveSession(withJwt(stored(), now() - 10));
    expect(loadSession()).toBeNull();
  });
});

describe("authenticated restoration", () => {
  beforeEach(suppressAfterLogout);
  it("OIDC-RESTORE: suppression wins over unexpired stored JSON", async () => {
    fenceLocalSignOut();
    const raw = JSON.stringify(configured());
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
    const exp = now() + 3600;
    const raw = JSON.stringify(mutated(configured(), exp));
    const session = readStoredSessionSync(raw, (iss) => iss === issuer);
    expectJwtClaims(session);
    expect(session?.expiresAt).toBe(exp * 1000);
  });
});
