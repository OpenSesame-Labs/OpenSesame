import { describe, expect, it } from "vitest";
import {
  DomainError,
  approveDeviceAuth,
  authenticateClaim,
  canTransitionClaim,
  canTransitionDeviceAuth,
  completeClaim,
  consumeDeviceAuth,
  denyClaim,
  denyDeviceAuth,
  expireClaim,
  expireDeviceAuth,
  presentClaim,
  recordDevicePoll,
  reviewClaim,
  revokeClaim,
} from "../index.js";
import { fixtures } from "./fixtures.js";

const { now, pendingDeviceAuth } = fixtures;
const expired = () => ({ expiresAt: new Date(now.getTime() - 1) });

describe("claim state machine", () => {
  const pending = () => fixtures.pendingClaim().session;
  function reviewedClaim(session = pending()) {
    const presented = presentClaim(session, now);
    return reviewClaim(authenticateClaim(presented, now), {}, now);
  }

  it("allows the happy path pending→…→completed", () => {
    const session = pending();
    const presented = presentClaim(session, now);
    expect(presented.state).toBe("presented");
    expect(presented.version).toBe(session.version + 1);

    const authenticated = authenticateClaim(presented, now);
    expect(authenticated.state).toBe("authenticated");

    const reviewed = reviewClaim(
      authenticated,
      { acceptedItemIds: ["ci_project"] },
      now,
    );
    expect(reviewed.state).toBe("reviewed");

    const completed = completeClaim(reviewed, "prn_claimer", now);
    expect(completed.state).toBe("completed");
    expect(completed.completedByPrincipalId).toBe("prn_claimer");
    expect(completed.targetManifestDigest).toBe(session.targetManifestDigest);
  });

  it("allows deny from reviewed", () => {
    expect(denyClaim(reviewedClaim(), now).state).toBe("denied");
  });

  it("allows revoke/expire from non-terminal states", () => {
    for (const start of [pending, () => presentClaim(pending(), now)]) {
      expect(revokeClaim(start(), now).state).toBe("revoked");
      expect(expireClaim(start(), now).state).toBe("expired");
    }
  });

  it("rejects invalid transitions", () => {
    const session = pending();
    expect(() => authenticateClaim(session, now)).toThrow(DomainError);
    expect(() => completeClaim(session, "prn_x", now)).toThrow(DomainError);

    const completed = completeClaim(reviewedClaim(session), "prn_x", now);
    expect(() => revokeClaim(completed, now)).toThrow(DomainError);
    expect(() => presentClaim(completed, now)).toThrow(DomainError);
    expect(canTransitionClaim("completed", "pending")).toBe(false);
  });

  it("rejects operations on expired claims by clock", () => {
    const { session } = fixtures.pendingClaim(expired());
    expect(() => presentClaim(session, now)).toThrow(DomainError);
  });

  it("preserves immutable manifest digest across transitions", () => {
    const session = pending();
    const digest = session.targetManifestDigest;
    expect(
      completeClaim(reviewedClaim(session), "prn_x", now).targetManifestDigest,
    ).toBe(digest);
  });
});

describe("device authorization state machine", () => {
  it("allows pending→approved→consumed", () => {
    const pending = pendingDeviceAuth();
    const approved = approveDeviceAuth(pending, "prn_user", now);
    expect(approved.state).toBe("approved");
    expect(approved.approvedByPrincipalId).toBe("prn_user");
    const consumed = consumeDeviceAuth(approved, now);
    expect(consumed.state).toBe("consumed");
    expect(consumed.consumedAt).toEqual(now);
  });

  it("allows pending→denied and pending→expired", () => {
    expect(denyDeviceAuth(pendingDeviceAuth(), now).state).toBe("denied");
    expect(expireDeviceAuth(pendingDeviceAuth(), now).state).toBe("expired");
  });

  it("rejects invalid transitions", () => {
    const pending = pendingDeviceAuth();
    expect(() => consumeDeviceAuth(pending, now)).toThrow(DomainError);
    const denied = denyDeviceAuth(pending, now);
    expect(() => approveDeviceAuth(denied, "prn_x", now)).toThrow(DomainError);
    expect(canTransitionDeviceAuth("consumed", "pending")).toBe(false);
  });

  it("rejects ops after expiry by clock", () => {
    const s = pendingDeviceAuth(expired());
    expect(() => approveDeviceAuth(s, "prn_x", now)).toThrow(DomainError);
  });

  it("records polls without changing state", () => {
    const s = pendingDeviceAuth();
    const polled = recordDevicePoll(s, now);
    expect(polled.state).toBe("pending");
    expect(polled.pollCount).toBe(1);
    expect(polled.lastPolledAt).toEqual(now);
  });
});
