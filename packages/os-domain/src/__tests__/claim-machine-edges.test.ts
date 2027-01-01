import { describe, expect, it } from "vitest";
import {
  DomainError,
  authenticateClaim,
  canElevateAssurance,
  canTransitionClaim,
  completeClaim,
  denyClaim,
  expireClaim,
  maybeExpireClaim,
  presentClaim,
  reviewClaim,
  revokeClaim,
} from "../index.js";
import { fixtures } from "./fixtures.js";

const { now } = fixtures;
const freshClaim = () => fixtures.pendingClaim().session;
const beforeNow = (ms: number) => new Date(now.getTime() - ms);
function deniedClaim(decision: Parameters<typeof reviewClaim>[1] = {}) {
  const presented = presentClaim(freshClaim(), now);
  const authenticated = authenticateClaim(presented, now);
  return denyClaim(reviewClaim(authenticated, decision, now), now);
}

const expectDomainError = (fn: () => void, code: string) => {
  try {
    fn();
    expect.unreachable("should have thrown");
  } catch (cause) {
    expect(cause).toBeInstanceOf(DomainError);
    if (!(cause instanceof DomainError)) throw cause;
    expect(cause.code).toBe(code);
    return cause;
  }
};

describe("claim machine expiry guards", () => {
  it("rejects operations on a session already in the expired state", () => {
    const expired = expireClaim(freshClaim(), now);
    expectDomainError(() => presentClaim(expired, now), "EXPIRED");
  });

  it("reports EXPIRED with details when the clock is past expiresAt", () => {
    const { session } = fixtures.pendingClaim({
      expiresAt: beforeNow(1),
    });
    const error = expectDomainError(
      () => presentClaim(session, now),
      "EXPIRED",
    );
    expect(error.details).toMatchObject({ id: session.id });
  });

  it("still reports INVALID_TRANSITION (not EXPIRED) for terminal sessions past TTL", () => {
    let s = fixtures.pendingClaim({
      expiresAt: beforeNow(1),
    }).session;
    s = presentClaim(s, beforeNow(5000));
    s = authenticateClaim(s, beforeNow(4000));
    s = reviewClaim(s, {}, beforeNow(3000));
    const completed = completeClaim(s, "prn_claimer", beforeNow(2000));
    expectDomainError(() => presentClaim(completed, now), "INVALID_TRANSITION");
  });
});

describe("claim machine transition guards", () => {
  it("rejects completeClaim from any state but reviewed", () => {
    for (const session of [freshClaim(), presentClaim(freshClaim(), now)]) {
      expectDomainError(
        () => completeClaim(session, "prn_x", now),
        "INVALID_TRANSITION",
      );
    }
  });

  for (const [name, transition] of [
    ["rejects revoke from completed/denied and re-revoke", revokeClaim],
    ["rejects expire from terminal states and re-expire", expireClaim],
  ] as const) {
    it(name, () => {
      for (const session of [deniedClaim(), transition(freshClaim(), now)]) {
        expectDomainError(() => transition(session, now), "INVALID_TRANSITION");
      }
    });
  }

  it("deny from reviewed stamps completedAt", () => {
    const denied = deniedClaim({ acceptedItemIds: [] });
    expect(denied.state).toBe("denied");
    expect(denied.completedAt).toEqual(now);
    expect(denied.reviewDecision).toEqual({ acceptedItemIds: [] });
  });

  it("revoke stamps revokedAt and bumps the version", () => {
    const pending = freshClaim();
    const revoked = revokeClaim(pending, now);
    expect(revoked.revokedAt).toEqual(now);
    expect(revoked.version).toBe(pending.version + 1);
  });

  it("reports false for unknown claim states in canTransitionClaim", () => {
    // @ts-expect-error deliberate out-of-union probe
    expect(canTransitionClaim("archived", "pending")).toBe(false);
  });
});

describe("maybeExpireClaim", () => {
  it("returns terminal sessions unchanged", () => {
    const revoked = revokeClaim(freshClaim(), now);
    const result = maybeExpireClaim(
      revoked,
      () => new Date(now.getTime() + 3_600_000),
    );
    expect(result).toBe(revoked);
  });

  it("returns unexpired sessions unchanged", () => {
    const { session } = fixtures.pendingClaim();
    expect(maybeExpireClaim(session, () => now)).toBe(session);
  });

  it("expires sessions past their TTL", () => {
    const { session } = fixtures.pendingClaim();
    const expired = maybeExpireClaim(
      session,
      () => new Date(session.expiresAt.getTime() + 1),
    );
    expect(expired.state).toBe("expired");
    expect(expired.version).toBe(session.version + 1);
  });

  it("defaults to the wall clock", () => {
    const { session } = fixtures.pendingClaim({
      expiresAt: new Date(Date.now() - 1),
    });
    expect(maybeExpireClaim(session).state).toBe("expired");
  });
});

describe("canElevateAssurance", () => {
  it("always allows staying at the current level", () => {
    for (const level of [
      "provisional",
      "self_asserted",
      "verified",
      "mfa",
      "phishing_resistant",
      "enterprise_managed",
      "workload_attested",
    ] as const) {
      expect(canElevateAssurance(level, level)).toBe(true);
    }
  });

  it("allows provisional -> self_asserted | verified only", () => {
    expect(canElevateAssurance("provisional", "self_asserted")).toBe(true);
    expect(canElevateAssurance("provisional", "verified")).toBe(true);
    expect(canElevateAssurance("provisional", "mfa")).toBe(false);
    expect(canElevateAssurance("provisional", "phishing_resistant")).toBe(
      false,
    );
  });

  it("allows self_asserted -> verified only", () => {
    expect(canElevateAssurance("self_asserted", "verified")).toBe(true);
    expect(canElevateAssurance("self_asserted", "mfa")).toBe(false);
    expect(canElevateAssurance("self_asserted", "provisional")).toBe(false);
  });

  it("allows verified -> mfa | phishing_resistant | enterprise_managed | workload_attested", () => {
    expect(canElevateAssurance("verified", "mfa")).toBe(true);
    expect(canElevateAssurance("verified", "phishing_resistant")).toBe(true);
    expect(canElevateAssurance("verified", "enterprise_managed")).toBe(true);
    expect(canElevateAssurance("verified", "workload_attested")).toBe(true);
    expect(canElevateAssurance("verified", "self_asserted")).toBe(false);
  });

  it("allows mfa -> phishing_resistant | enterprise_managed only", () => {
    expect(canElevateAssurance("mfa", "phishing_resistant")).toBe(true);
    expect(canElevateAssurance("mfa", "enterprise_managed")).toBe(true);
    expect(canElevateAssurance("mfa", "verified")).toBe(false);
    expect(canElevateAssurance("mfa", "workload_attested")).toBe(false);
  });

  it("falls back to strict ordering for the remaining levels", () => {
    expect(
      canElevateAssurance("phishing_resistant", "enterprise_managed"),
    ).toBe(true);
    expect(canElevateAssurance("phishing_resistant", "workload_attested")).toBe(
      true,
    );
    expect(canElevateAssurance("enterprise_managed", "workload_attested")).toBe(
      true,
    );
    expect(
      canElevateAssurance("enterprise_managed", "phishing_resistant"),
    ).toBe(false);
    expect(canElevateAssurance("workload_attested", "enterprise_managed")).toBe(
      false,
    );
  });
});
