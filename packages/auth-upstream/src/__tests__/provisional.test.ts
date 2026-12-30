import { describe, expect, it } from "vitest";
import { noEmailAutoLinkPolicy } from "../email-link.js";
import { MemoryPrincipalMappingStore } from "../mapping.js";
import {
  createProvisionalPrincipal,
  upgradeProvisionalToUpstream as upgrade,
} from "../provisional.js";

function upstream(
  principalId: string,
  betterAuthUserId = "ba_user",
  upstreamSubject = "sub-1",
) {
  return {
    principalId,
    betterAuthUserId,
    upstreamProviderId: "mock",
    upstreamSubject,
  };
}

async function provisional() {
  const store = new MemoryPrincipalMappingStore();
  return { store, ...(await createProvisionalPrincipal(store)) };
}

async function pair() {
  const { store, mapping: a } = await provisional();
  const { mapping: b } = await createProvisionalPrincipal(store);
  return { store, a: a.principalId, b: b.principalId };
}

describe("createProvisionalPrincipal", () => {
  it("applies default ttl, quota profile, and allowed actions", async () => {
    const { store, mapping, session } = await provisional();

    expect(mapping.principalId).toMatch(/^prn_/);
    expect(mapping.betterAuthUserId).toMatch(/^ba_anon_/);
    expect(session.id).toMatch(/^ps_[0-9a-f]{32}$/);
    expect(session.quotaProfile).toBe("anonymous");
    expect(session.allowedActions).toEqual(["claim.create", "browse"]);
    // Default TTL is 24h.
    expect(session.expiresAt.getTime() - session.createdAt.getTime()).toBe(
      24 * 60 * 60 * 1000,
    );
    expect(session.claimedAt).toBeUndefined();
    expect(session.revokedAt).toBeUndefined();

    // The mapping is persisted and findable.
    expect(await store.findByPrincipalId(mapping.principalId)).toBeDefined();
  });

  it("honors explicit ttl, quota profile, and allowed actions", async () => {
    const store = new MemoryPrincipalMappingStore();
    const { session } = await createProvisionalPrincipal(store, {
      ttlMs: 60_000,
      quotaProfile: "beta-tester",
      allowedActions: ["browse"],
    });

    expect(session.quotaProfile).toBe("beta-tester");
    expect(session.allowedActions).toEqual(["browse"]);
    expect(session.expiresAt.getTime() - session.createdAt.getTime()).toBe(
      60_000,
    );
  });
});

describe("upgradeProvisionalToUpstream error paths", () => {
  it("rejects an unknown principal", async () => {
    const store = new MemoryPrincipalMappingStore();
    await expect(
      upgrade(store, upstream("prn_missing", "ba_x", "sub-1")),
    ).rejects.toThrow("Unknown principal: prn_missing");
  });

  it("rejects upgrading onto an upstream identity owned by another principal", async () => {
    const { store, a, b } = await pair();

    await upgrade(store, upstream(a, "ba_a", "same-sub"));

    await expect(
      upgrade(store, upstream(b, "ba_b", "same-sub")),
    ).rejects.toThrow(
      "Upstream identity already linked to a different principal",
    );
    // The loser stays provisional.
    expect((await store.findByPrincipalId(b))?.provisional).toBe(true);
  });

  it("re-upgrading the same principal onto its own upstream link is idempotent", async () => {
    const { store, mapping } = await provisional();
    const input = upstream(mapping.principalId);
    await upgrade(store, input);
    const again = await upgrade(store, input);
    expect(again.provisional).toBe(false);
    expect(again.upstreamSubject).toBe("sub-1");
  });

  it("leaves email unset when the upgrade input omits it", async () => {
    const { store, mapping } = await provisional();
    const upgraded = await upgrade(store, upstream(mapping.principalId));
    expect(upgraded.email).toBeUndefined();
    expect(upgraded.upgradedAt).toBeInstanceOf(Date);
  });
});

describe("principal mapping", () => {
  it("preserves principal id on provisional → upstream upgrade", async () => {
    const { store, mapping, session } = await provisional();

    expect(mapping.provisional).toBe(true);
    expect(session.principalId).toBe(mapping.principalId);

    const upgraded = await upgrade(store, {
      ...upstream(mapping.principalId, "ba_user_upgraded", "user-42"),
      email: "user@example.com",
    });

    expect(upgraded.principalId).toBe(mapping.principalId);
    expect(upgraded.provisional).toBe(false);
    expect(upgraded.upstreamSubject).toBe("user-42");

    const byBa = await store.findByBetterAuthUserId("ba_user_upgraded");
    expect(byBa?.principalId).toBe(mapping.principalId);
  });
});

describe("email auto-link", () => {
  it("policy never auto-links by email", () => {
    expect(noEmailAutoLinkPolicy.autoLinkByEmail).toBe(false);
    expect(noEmailAutoLinkPolicy.shouldAutoLinkOnEmail("a@b.co")).toBe(false);
    expect(
      noEmailAutoLinkPolicy.canMergeByEmailAlone(
        { email: "same@example.com", principalId: "a" },
        { email: "same@example.com", principalId: "b" },
      ),
    ).toBe(false);
  });

  it("does not merge two principals that share an email", async () => {
    const { store, a, b } = await pair();

    const email = "shared@example.com";
    for (const [id, suffix] of [
      [a, "a"],
      [b, "b"],
    ] as const) {
      await upgrade(store, {
        ...upstream(id, `ba_${suffix}`, `sub-${suffix}`),
        email,
      });
    }
    const byEmail = await store.findByEmail(email);
    // Store may retain last write for email index, but principals remain distinct.
    expect(a).not.toBe(b);
    const principalA = await store.findByPrincipalId(a);
    const principalB = await store.findByPrincipalId(b);
    expect(principalA?.principalId).toBe(a);
    expect(principalB?.principalId).toBe(b);
    expect(principalA?.principalId).not.toBe(principalB?.principalId);
    // Email lookup alone is not an auto-link decision surface.
    expect(
      noEmailAutoLinkPolicy.shouldAutoLinkOnEmail(byEmail?.email ?? ""),
    ).toBe(false);
  });
});
