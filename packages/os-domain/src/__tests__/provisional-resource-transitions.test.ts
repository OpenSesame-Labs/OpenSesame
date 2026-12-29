import { describe, expect, it } from "vitest";
import {
  DomainError,
  activateProvisionalResource as activate,
  beginResourceDeletion as begin,
  canTransitionResource as canTransition,
  maybeExpireProvisionalResource as checkExpiry,
  completeResourceDeletion as complete,
  expireProvisionalResource as expire,
  quarantineResource as quarantine,
} from "../index.js";
import { fixtures } from "./fixtures.js";

const { now } = fixtures;
const at = (ms: number) => new Date(now.getTime() + ms);
const fresh = () => fixtures.provisionalResource();
const active = () => activate(fresh(), now);
const overdue = () =>
  quarantine(fixtures.provisionalResource({ expiresAt: at(-1) }), now);

describe("provisional resource state machine", () => {
  it("allows provisional→active", () => {
    expect(active().state).toBe("active");
  });
  it("allows provisional→expired→deleting→deleted", () => {
    const expired = expire(fresh(), now);
    expect(expired.state).toBe("expired");
    const deleting = begin(expired, now);
    expect(deleting.state).toBe("deleting");
    expect(complete(deleting, now).state).toBe("deleted");
  });
  it("allows quarantine from provisional", () => {
    expect(quarantine(fresh(), now).state).toBe("quarantined");
  });
  it("rejects invalid transitions", () => {
    const deleted = complete(begin(expire(fresh(), now), now), now);
    expect(() => activate(deleted, now)).toThrow(DomainError);
  });
  it("auto-expires via injected clock", () => {
    const r = fixtures.provisionalResource({ expiresAt: at(1000) });
    expect(checkExpiry(r, () => now).state).toBe("provisional");
    expect(checkExpiry(r, () => at(1000)).state).toBe("expired");
    expect(checkExpiry(r, () => at(2000)).state).toBe("expired");
  });
});

describe("provisional resource machine edges", () => {
  it("allows active->expired, active->deleting, active->quarantined", () => {
    expect(expire(active(), now).state).toBe("expired");
    expect(begin(active(), now).state).toBe("deleting");
    expect(quarantine(active(), now).state).toBe("quarantined");
  });
  it("allows quarantined->deleting and quarantined->expired", () => {
    expect(begin(quarantine(fresh(), now), now).state).toBe("deleting");
    expect(checkExpiry(overdue(), () => now).state).toBe("quarantined");
    expect(canTransition("quarantined", "expired")).toBe(true);
    expect(expire(overdue(), now).state).toBe("expired");
  });
  it("bumps version and stamps updatedAt on each transition", () => {
    const r = fresh();
    const later = at(1000);
    const result = activate(r, later);
    expect(result.version).toBe(r.version + 1);
    expect(result.updatedAt).toEqual(later);
    expect(result.id).toBe(r.id);
  });
  it("rejects reactivation from quarantined", () => {
    const held = quarantine(fresh(), now);
    expect(() => activate(held, now)).toThrow(DomainError);
  });
  it("rejects transitions out of deleted", () => {
    const deleted = complete(begin(active(), now), now);
    expect(deleted.state).toBe("deleted");
    expect(canTransition("deleted", "active")).toBe(false);
    expect(canTransition("deleted", "deleted")).toBe(false);
    expect(() => activate(deleted, now)).toThrow(DomainError);
    expect(() => complete(deleted, now)).toThrow(DomainError);
  });
});

describe("maybeExpireProvisionalResource", () => {
  it("returns non-provisional/non-active resources unchanged even past TTL", () => {
    const held = overdue();
    expect(checkExpiry(held, () => now)).toBe(held);
  });
  it("returns provisional resources without an expiresAt unchanged", () => {
    const { expiresAt: _expiresAt, ...r } = fresh();
    expect(checkExpiry(r, () => now)).toBe(r);
  });
  it("expires active resources past their TTL", () => {
    expect(checkExpiry(active(), () => at(3_600_001)).state).toBe("expired");
  });
  it("defaults to the wall clock", () => {
    const r = fixtures.provisionalResource({
      expiresAt: new Date(Date.now() - 1),
    });
    expect(checkExpiry(r).state).toBe("expired");
  });
});
