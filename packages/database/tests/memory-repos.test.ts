import { randomUUID } from "node:crypto";
import { overlapCast } from "@opensesame/os-domain";
import { beforeEach, describe, expect, it } from "vitest";
import { ConflictError, MemoryRepositories, withOutbox } from "../src/index.js";
import { makeClaim, makeIdentity, makePrincipal } from "./factories.js";

let repos: MemoryRepositories;
beforeEach(() => {
  repos = new MemoryRepositories();
});

const tuple = (subject: string) => ({
  kind: "oidc" as const,
  issuer: "https://idp.example",
  subject,
});

const register = () => repos.principals.create(makePrincipal());

describe("MemoryRepositories", () => {
  it("creates a principal", async () => {
    const principal = makePrincipal();
    const created = await repos.principals.create(principal);
    expect(created.id).toBe(principal.id);
    expect(await repos.principals.getById(principal.id)).toEqual(created);
  });

  it("cloneClaim isolates reviewDecision mutations", async () => {
    const created = await repos.claimSessions.create(
      makeClaim({
        tokenDigest: new Uint8Array([1, 2, 3, 4]),
        reviewDecision: { verdict: "allow", nested: { note: "orig" } },
      }),
    );
    const loaded = await repos.claimSessions.getById(created.id);
    expect(loaded?.reviewDecision).toEqual({
      verdict: "allow",
      nested: { note: "orig" },
    });
    if (!loaded?.reviewDecision) throw new Error("missing review decision");
    const reviewDecision: { nested: { note: string } } = overlapCast(
      loaded.reviewDecision,
    );
    reviewDecision.nested.note = "mutated";
    const again = await repos.claimSessions.getById(created.id);
    expect(again?.reviewDecision).toEqual({
      verdict: "allow",
      nested: { note: "orig" },
    });
  });

  it("rejects external identity unique collision on kind+issuer+tenant+subject", async () => {
    const a = await register();
    const b = await register();
    const key = { ...tuple("user-1"), tenant: "acme" };
    const identities = repos.externalIdentities;
    await identities.create(makeIdentity(a.id, key));
    await expect(
      identities.create(makeIdentity(b.id, key)),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("does not enforce email uniqueness", async () => {
    const a = await register();
    const b = await register();
    const emailNormalized = "same@example.com";
    for (const [principal, subject] of [
      [a, "sub-a"],
      [b, "sub-b"],
    ] as const) {
      await repos.externalIdentities.create(
        makeIdentity(principal.id, { subject, emailNormalized }),
      );
    }
    const matches =
      await repos.externalIdentities.listByEmailNormalized(emailNormalized);
    expect(matches).toHaveLength(2);
    expect(new Set(matches.map((m) => m.principalId))).toEqual(
      new Set([a.id, b.id]),
    );
  });

  it("enforces claim row version CAS", async () => {
    const claim = await repos.claimSessions.create(
      makeClaim({ tokenDigest: new Uint8Array([1, 2, 3, 4]), version: 1 }),
    );

    const updated = await repos.claimSessions.updateWithVersion(claim.id, 1, {
      state: "presented",
      presentedAt: new Date(),
    });
    expect(updated.version).toBe(2);
    expect(updated.state).toBe("presented");

    await expect(
      repos.claimSessions.updateWithVersion(claim.id, 1, {
        state: "authenticated",
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    const again = await repos.claimSessions.updateWithVersion(claim.id, 2, {
      state: "authenticated",
      authenticatedAt: new Date(),
    });
    expect(again.version).toBe(3);
  });

  it("appends outbox in the same transaction as domain writes", async () => {
    const principal = makePrincipal();

    const { result, outbox } = await withOutbox(
      repos,
      {
        id: randomUUID(),
        aggregateType: "principal",
        aggregateId: principal.id,
        eventType: "principal.created",
        payload: { principalId: principal.id },
      },
      async (uow) => {
        return repos.principals.create(principal, uow);
      },
    );

    expect(result.id).toBe(principal.id);
    expect(outbox.eventType).toBe("principal.created");
    const unpublished = await repos.outbox.listUnpublished();
    expect(unpublished.map((e) => e.id)).toContain(outbox.id);
  });
});

describe("authorizationRequests repository", () => {
  function createRequest(principalId = randomUUID()) {
    const now = new Date();
    return repos.authorizationRequests.create({
      id: randomUUID(),
      principalId,
      requesterRef: "req_opaque",
      authorizationDetails: [{ type: "connection_delegation" }],
      requestDigest: "a".repeat(64),
      bindingMessage: "Read acme/catalog issues",
      status: "pending",
      intervalSeconds: 5,
      createdAt: now,
      expiresAt: new Date(now.getTime() + 300_000),
      version: 1,
    });
  }

  it("adversarial: two approvers racing cannot both believe they settled it", async () => {
    const { id, version } = await createRequest();
    const settle = (status: "approved" | "denied") =>
      repos.authorizationRequests.updateWithVersion(id, version, { status });
    await settle("approved");
    await expect(settle("denied")).rejects.toBeInstanceOf(ConflictError);
  });

  it("contract: an inbox lists only its own principal's requests", async () => {
    const mine = randomUUID();
    const theirs = randomUUID();
    await createRequest(mine);
    await createRequest(theirs);

    const listed = await repos.authorizationRequests.listForPrincipal(mine);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.principalId).toBe(mine);
  });

  it("property: filtering by status excludes settled requests", async () => {
    const principalId = randomUUID();
    const open = await createRequest(principalId);
    const closed = await createRequest(principalId);
    await repos.authorizationRequests.updateWithVersion(
      closed.id,
      closed.version,
      { status: "denied" },
    );

    const pending = await repos.authorizationRequests.listForPrincipal(
      principalId,
      { status: "pending" },
    );
    expect(pending.map((r) => r.id)).toEqual([open.id]);
  });

  it("chaos: a stored request is a copy, so mutating it cannot rewrite the row", async () => {
    const created = await createRequest();
    created.status = "approved";
    created.authorizationDetails.push({ type: "smuggled" });

    const fresh = await repos.authorizationRequests.getById(created.id);
    expect(fresh?.status).toBe("pending");
    expect(fresh?.authorizationDetails).toEqual([
      { type: "connection_delegation" },
    ]);
  });
});

describe("memory external identities under concurrent transactions", () => {
  it.each([
    [
      "rejects the second commit of the same tuple instead of retargeting lookups",
      "shared-subject",
      false,
    ],
    [
      "strands none of the losing transaction's earlier writes",
      "raced-subject",
      true,
    ],
  ] as const)("%s", async (_title, subject, deferPrincipal) => {
    const identities = repos.externalIdentities;
    const key = tuple(subject);
    const winner = makeIdentity((await register()).id, key);
    const loser = deferPrincipal ? makePrincipal() : await register();
    const losingTx = repos.transaction(async (uow) => {
      if (deferPrincipal) await repos.principals.create(loser, uow);
      await identities.create(makeIdentity(loser.id, key), uow);
      // Both inserts pass their call-time checks. Commit the independent
      // transaction first so the deferred insert must conflict at commit.
      const winningTx = repos.transaction((tx) =>
        identities.create(winner, tx),
      );
      await expect(winningTx).resolves.toMatchObject({ id: winner.id });
    });
    await expect(losingTx).rejects.toBeInstanceOf(ConflictError);
    const found = await identities.findByTuple(key);
    expect(found?.id).toBe(winner.id);
    expect(found?.principalId).toBe(winner.principalId);
    expect(await identities.listByPrincipal(loser.id)).toHaveLength(0);
    if (deferPrincipal)
      expect(await repos.principals.getById(loser.id)).toBeNull();
  });

  it("allows deleting and recreating a tuple in one transaction", async () => {
    const identities = repos.externalIdentities;
    const key = tuple("moved-subject");
    const first = await register();
    const second = await register();
    const original = makeIdentity(first.id, key);
    await identities.create(original);
    const replacement = makeIdentity(second.id, key);
    await repos.transaction(async (uow) => {
      await identities.deleteById(original.id, uow);
      await identities.create(replacement, uow);
    });
    const found = await identities.findByTuple(key);
    expect(found?.id).toBe(replacement.id);
    expect(found?.principalId).toBe(second.id);
  });

  it("still rejects a duplicate tuple outside any transaction", async () => {
    const principal = await register();
    const insert = () =>
      repos.externalIdentities.create(
        makeIdentity(principal.id, tuple("solo-subject")),
      );
    await insert();
    await expect(insert()).rejects.toBeInstanceOf(ConflictError);
  });
});
