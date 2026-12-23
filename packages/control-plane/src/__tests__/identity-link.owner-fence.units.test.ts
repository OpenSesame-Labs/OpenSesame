import { ConflictError } from "@opensesame/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { attachVerifiedExternalIdentity } from "../services/identity-link.js";
import {
  type Fakes,
  INPUT,
  identity,
  makeFakes,
  principal,
} from "./identity-link-fakes.js";

/**
 * The verified-email join lands an identity on SOMEONE ELSE's principal, so
 * it is fenced on that owner's state before, during and after the write.
 */

let f: Fakes;

beforeEach(() => {
  f = makeFakes();
});

describe("the verified-email join is fenced on the owner", () => {
  it("refuses the verified-email join before writing anything when the road forbids it", async () => {
    // Chair gauntlet round 3: an authenticated link road acting for a
    // durable caller must not silently merge onto the address's owner.
    // The fence refuses ahead of the write — no row lands anywhere.
    f.principals.set(
      "prn_someone_else",
      principal({
        id: "prn_someone_else",
        state: "active",
        assurance: "verified",
      }),
    );
    f.identities.push(
      identity({
        id: "xid_other",
        principalId: "prn_someone_else",
        subject: "a-different-subject",
        emailNormalized: "person@example.com",
        emailVerified: true,
      }),
    );

    const result = await attachVerifiedExternalIdentity(f.ctx, "prn_1", {
      ...INPUT,
      emailNormalized: "person@example.com",
      emailVerified: true,
      joinByVerifiedEmail: false,
    });

    expect(result).toMatchObject({ ok: false, error: "identity_collision" });
    expect(f.created).toHaveLength(0);
  });

  it("refuses the verified-email join before writing anything when the owner is suspended", async () => {
    // Gauntlet round 4 (grok/opencode/kimi): the adoption roads refuse a
    // non-active owner, but the attach wrote the identity row onto that
    // owner first and the route still answered 201 with its id. The fence
    // belongs ahead of the write, at the admission chokepoint.
    f.principals.set(
      "prn_someone_else",
      principal({
        id: "prn_someone_else",
        state: "suspended",
        assurance: "verified",
      }),
    );
    f.identities.push(
      identity({
        id: "xid_other",
        principalId: "prn_someone_else",
        subject: "a-different-subject",
        emailNormalized: "person@example.com",
        emailVerified: true,
      }),
    );

    const result = await attachVerifiedExternalIdentity(f.ctx, "prn_1", {
      ...INPUT,
      emailNormalized: "person@example.com",
      emailVerified: true,
    });

    expect(result).toMatchObject({ ok: false, error: "identity_collision" });
    expect(f.created).toHaveLength(0);
  });

  it("does not leave the join written when the owner is suspended during the write", async () => {
    // Gauntlet round 5: the pre-write state read and the identity insert
    // are separate awaits. A suspension landing between them must not
    // leave a fresh identity bound to a dead principal or report success.
    f.principals.set(
      "prn_someone_else",
      principal({
        id: "prn_someone_else",
        state: "active",
        assurance: "verified",
      }),
    );
    f.identities.push(
      identity({
        id: "xid_other",
        principalId: "prn_someone_else",
        subject: "a-different-subject",
        emailNormalized: "person@example.com",
        emailVerified: true,
      }),
    );
    f.createImpl = async (record) => {
      f.principals.set(
        "prn_someone_else",
        principal({
          id: "prn_someone_else",
          state: "suspended",
          assurance: "verified",
          version: 2,
        }),
      );
      return record;
    };

    const result = await attachVerifiedExternalIdentity(f.ctx, "prn_1", {
      ...INPUT,
      emailNormalized: "person@example.com",
      emailVerified: true,
    });

    expect(result).toMatchObject({ ok: false, error: "identity_collision" });
    expect(
      f.identities.filter((row) => row.subject === INPUT.subject),
    ).toHaveLength(0);
    expect(
      f.audits.filter((a) => a.eventType === "principal.identity_linked"),
    ).toHaveLength(0);
  });
});

const REFUSED = {
  ok: false,
  error: "identity_collision",
  message:
    "External identity already bound to another principal; merge requires dual authentication",
};

const EMAIL_JOIN = {
  ...INPUT,
  emailNormalized: "person@example.com",
  emailVerified: true,
};

/** Another principal that already owns the verified address. */
function seedAddressOwner(state: "active" | "closed" = "active"): void {
  f.principals.set(
    "prn_owner",
    principal({ id: "prn_owner", state, assurance: "verified" }),
  );
  f.identities.push(
    identity({
      id: "xid_owner",
      principalId: "prn_owner",
      subject: "a-different-subject",
      emailNormalized: "person@example.com",
      emailVerified: true,
    }),
  );
}

/** Runs `change` once the row's transaction has committed. */
function afterCommit(change: () => void): void {
  const { transaction } = f.ctx.repos;
  f.ctx.repos.transaction = async (fn) => {
    const value = await transaction(fn);
    change();
    return value;
  };
}

/** Nothing of a refused attach may outlive the refusal. */
function expectNothingBound(): void {
  expect(f.identities.filter((row) => row.subject === INPUT.subject)).toEqual(
    [],
  );
  expect(f.audits).toEqual([]);
}

describe("an owner that stops being active around the write", () => {
  it("writes nothing for a closed owner", async () => {
    seedAddressOwner("closed");
    expect(
      await attachVerifiedExternalIdentity(f.ctx, "prn_1", EMAIL_JOIN),
    ).toEqual(REFUSED);
    expect(f.created).toEqual([]);
  });

  it("writes nothing for an owner that is already gone", async () => {
    seedAddressOwner();
    const { findVerifiedByEmail } = f.ctx.repos.externalIdentities;
    f.ctx.repos.externalIdentities.findVerifiedByEmail = async (email) => {
      const match = await findVerifiedByEmail(email);
      f.principals.delete("prn_owner");
      return match;
    };
    expect(
      await attachVerifiedExternalIdentity(f.ctx, "prn_1", EMAIL_JOIN),
    ).toEqual(REFUSED);
    expect(f.created).toEqual([]);
  });

  it.each([
    ["prn_1", "suspended"],
    ["prn_owner", "suspended"],
    ["prn_owner", "deleted"],
  ])(
    "rolls the new row back when %s is %s during the write",
    async (owner, change) => {
      if (owner === "prn_owner") seedAddressOwner();
      f.createImpl = async (record) => {
        if (change === "deleted") f.principals.delete(owner);
        else
          f.principals.set(
            owner,
            principal({ id: owner, state: "suspended", assurance: "verified" }),
          );
        return record;
      };
      const { transaction } = f.ctx.repos;
      const rolledBack = vi.fn();
      f.ctx.repos.transaction = (fn) =>
        transaction(fn).catch((err) => {
          rolledBack(err);
          throw err;
        });

      const input = owner === "prn_owner" ? EMAIL_JOIN : INPUT;
      expect(
        await attachVerifiedExternalIdentity(f.ctx, "prn_1", input),
      ).toEqual(REFUSED);
      expect(rolledBack).toHaveBeenCalledExactlyOnceWith(
        new ConflictError(REFUSED.message),
      );
      expectNothingBound();
    },
  );

  it.each([
    { state: "suspended", assurance: "verified" },
    { state: "active", assurance: "provisional" },
  ] as const)(
    "unbinds the row when the owner settles as %j after the commit",
    async (settled) => {
      afterCommit(() => f.principals.set("prn_1", principal(settled)));
      expect(
        await attachVerifiedExternalIdentity(f.ctx, "prn_1", INPUT),
      ).toEqual(REFUSED);
      expect(f.created).toHaveLength(1);
      expectNothingBound();
    },
  );

  it("unbinds a join whose owner is gone after the commit", async () => {
    seedAddressOwner();
    afterCommit(() => f.principals.delete("prn_owner"));
    expect(
      await attachVerifiedExternalIdentity(f.ctx, "prn_1", EMAIL_JOIN),
    ).toEqual(REFUSED);
    expectNothingBound();
  });

  it("still answers a collision when the clean-up delete fails", async () => {
    f.createImpl = async () => {
      throw new ConflictError("unique index");
    };
    f.ctx.repos.externalIdentities.deleteById = async () => {
      throw new Error("connection lost");
    };
    expect(await attachVerifiedExternalIdentity(f.ctx, "prn_1", INPUT)).toEqual(
      { ...REFUSED, message: "unique index" },
    );
  });
});

describe("the lookup is scoped by tenant", () => {
  it("does not resolve another tenant's identity with the same issuer and subject", async () => {
    // SAML entityIDs are tenant-asserted: two organizations can name the same
    // one, and a forged assertion in one must not reach the other's principal.
    f.identities.push(
      identity({ principalId: "prn_other_tenant", tenant: "org_a" }),
    );
    const result = await attachVerifiedExternalIdentity(f.ctx, "prn_1", {
      ...INPUT,
      tenant: "org_b",
    });
    expect(result).toMatchObject({ ok: true, alreadyLinked: false });
    expect(f.created[0]).toMatchObject({
      id: expect.stringMatching(/^xid_[0-9a-f-]{36}$/),
      principalId: "prn_1",
      tenant: "org_b",
    });
    expect(
      await attachVerifiedExternalIdentity(f.ctx, "prn_1", {
        ...INPUT,
        tenant: "org_a",
      }),
    ).toEqual(REFUSED);
  });

  it("leaves an absent tenant out of the lookup and the row", async () => {
    const findByTuple = vi.spyOn(f.ctx.repos.externalIdentities, "findByTuple");
    await attachVerifiedExternalIdentity(f.ctx, "prn_1", INPUT);
    expect(Object.keys(findByTuple.mock.calls[0]?.[0] ?? {})).toEqual([
      "kind",
      "issuer",
      "subject",
    ]);
    expect(f.created[0]).not.toHaveProperty("tenant");
  });
});
