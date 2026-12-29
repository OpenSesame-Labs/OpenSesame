import { describe, expect, it } from "vitest";
import {
  DomainError,
  assertDependencyClosure,
  assertManifestImmutable,
  assertNotSameAsDeviceAuth,
  assertPrincipalIdStable,
  elevatePrincipalAssurance,
  isProvisionalPrincipal,
  newPrincipalId,
} from "../index.js";
import { fixtures } from "./fixtures.js";

const { now, provisionalPrincipal, verifiedPrincipal } = fixtures;

function rejection(action: () => void) {
  try {
    action();
  } catch (cause) {
    expect(cause).toBeInstanceOf(DomainError);
    return cause;
  }
  throw new Error("Expected a domain error");
}

function accept(...ids: string[]) {
  assertDependencyClosure(fixtures.claimItems("claimpub001"), new Set(ids));
}

describe("domain invariants", () => {
  it("treats provisional as principal state, not a separate type", () => {
    const p = provisionalPrincipal();
    expect(isProvisionalPrincipal(p)).toBe(true);
    const upgraded = elevatePrincipalAssurance(p, "verified", "active", now);
    expect(upgraded.id).toBe(p.id);
    expect(upgraded.assurance).toBe("verified");
    assertPrincipalIdStable(p, upgraded);
  });

  it("rejects principal id mutation", () => {
    const p = provisionalPrincipal();
    expect(() => assertPrincipalIdStable(p, { ...p, id: "prn_other" })).toThrow(
      DomainError,
    );
  });

  it("keeps claim ≠ device authorization", () => {
    const { session } = fixtures.pendingClaim();
    const device = fixtures.pendingDeviceAuth({ id: session.id });
    expect(() => assertNotSameAsDeviceAuth(session, device)).toThrow(
      DomainError,
    );
    expect(() =>
      assertNotSameAsDeviceAuth(session, fixtures.pendingDeviceAuth()),
    ).not.toThrow();
  });

  it("enforces partial claim dependency closure", () => {
    expect(() => accept("ci_resource")).toThrow(DomainError);
    expect(() => accept("ci_project", "ci_resource")).not.toThrow();
    expect(() => accept("ci_project")).not.toThrow();
    expect(rejection(() => accept())).toMatchObject({
      code: "DEPENDENCY_CLOSURE",
      details: { itemId: "ci_project" },
    });
  });
});

describe("assertDependencyClosure", () => {
  it("rejects accepting an unknown claim item", () => {
    const error = rejection(() =>
      accept("ci_project", "ci_resource", "ci_ghost"),
    );
    expect(error).toMatchObject({
      code: "NOT_FOUND",
      details: { id: "ci_ghost" },
    });
  });

  it("reports the missing dependency in the error details", () => {
    expect(rejection(() => accept("ci_resource"))).toMatchObject({
      code: "DEPENDENCY_CLOSURE",
      details: { itemId: "ci_resource", missingDependency: "ci_project" },
    });
  });

  it("accepts a superset that satisfies every required item and dependency", () => {
    expect(() => accept("ci_project", "ci_resource")).not.toThrow();
  });
});

describe("assertManifestImmutable", () => {
  it("accepts an identical manifest digest", () => {
    const { session } = fixtures.pendingClaim();
    expect(() =>
      assertManifestImmutable(session, { ...session }),
    ).not.toThrow();
  });

  it("rejects a changed manifest digest with IMMUTABLE_FIELD", () => {
    const { session } = fixtures.pendingClaim();
    const candidate = "sha256:tampered";
    const changed = { ...session, targetManifestDigest: candidate };
    expect(
      rejection(() => assertManifestImmutable(session, changed)),
    ).toMatchObject({
      code: "IMMUTABLE_FIELD",
      details: { original: session.targetManifestDigest, candidate },
    });
  });
});

describe("newPrincipalId", () => {
  it("defaults to the prn_ prefix", () => {
    expect(newPrincipalId()).toMatch(/^prn_[0-9a-f]{32}$/);
  });

  it("honors a custom prefix", () => {
    expect(newPrincipalId("svc")).toMatch(/^svc_[0-9a-f]{32}$/);
  });

  it("never repeats", () => {
    const ids = new Set(Array.from({ length: 64 }, () => newPrincipalId()));
    expect(ids.size).toBe(64);
  });
});

describe("elevatePrincipalAssurance", () => {
  it("flips a provisional principal to active by default", () => {
    const p = provisionalPrincipal();
    const next = elevatePrincipalAssurance(p, "verified", undefined, now);
    expect(next.state).toBe("active");
    expect(next.assurance).toBe("verified");
    expect(next.version).toBe(p.version + 1);
    expect(next.updatedAt).toEqual(now);
  });

  it("keeps the current state when elevating a non-provisional principal", () => {
    const p = verifiedPrincipal();
    const next = elevatePrincipalAssurance(p, "mfa", undefined, now);
    expect(next.state).toBe("active");
    expect(next.assurance).toBe("mfa");
  });

  it("stamps verifiedAt on first non-provisional elevation", () => {
    const p = provisionalPrincipal();
    expect(p.verifiedAt).toBeUndefined();
    const next = elevatePrincipalAssurance(p, "self_asserted", "active", now);
    expect(next.verifiedAt).toEqual(now);
  });

  it("preserves an existing verifiedAt timestamp", () => {
    const verifiedAt = new Date("2026-01-01T00:00:00.000Z");
    const p = verifiedPrincipal({ verifiedAt });
    const next = elevatePrincipalAssurance(p, "mfa", "active", now);
    expect(next.verifiedAt).toEqual(verifiedAt);
  });

  it("does not stamp verifiedAt when staying provisional", () => {
    const p = provisionalPrincipal();
    const next = elevatePrincipalAssurance(
      p,
      "provisional",
      "provisional",
      now,
    );
    expect(next.verifiedAt).toBeUndefined();
    expect(isProvisionalPrincipal(next)).toBe(true);
  });

  it("treats a provisional assurance on an active principal as provisional", () => {
    const p = provisionalPrincipal({ state: "active" });
    expect(isProvisionalPrincipal(p)).toBe(true);
  });

  it("does not treat a verified active principal as provisional", () => {
    expect(isProvisionalPrincipal(verifiedPrincipal())).toBe(false);
  });
});
