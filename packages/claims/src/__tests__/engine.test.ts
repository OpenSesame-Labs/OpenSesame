import { DomainError, fixtures } from "@opensesame/os-domain";
import { describe, expect, it, vi } from "vitest";
import {
  ClaimEngine,
  type CompleteDecision,
  type CreateClaimInput,
  MemoryClaimStore,
} from "../index.js";

const fixedClock = () => fixtures.now;
const both = () => ["ci_project", "ci_resource"];

function expectCode<T>(operation: Promise<T>, code: string) {
  return expect(operation).rejects.toMatchObject({ code });
}

function engine(clock?: () => Date, store = new MemoryClaimStore()) {
  return new ClaimEngine({
    pepper: fixtures.pepper,
    store,
    ...(clock ? { clock } : undefined),
  });
}

function bundle(
  targetManifest: CreateClaimInput["targetManifest"],
  claimId = "x",
): CreateClaimInput {
  return {
    type: "resource_bundle",
    targetManifest,
    items: fixtures.claimItems(claimId),
  };
}

async function reviewed(
  eng = engine(),
  input: CreateClaimInput = {
    ...bundle({ targets: [{ id: "prj_temp_001" }] }, "placeholder"),
    creatorPrincipalId: "prn_creator",
  },
  decision?: CompleteDecision,
) {
  const { session, token } = await eng.createClaim(input);
  const { id } = session;
  await eng.presentClaim(id, token);
  await eng.authenticateClaim(id);
  await eng.reviewClaim(id, decision ?? { acceptedItemIds: both() });
  const complete = (principal: string, choice = decision) =>
    eng.completeClaim(id, principal, choice ?? { acceptedItemIds: both() });
  return { id, token, complete };
}

describe("ClaimEngine", () => {
  it("creates claim with immutable manifest digest", async () => {
    const eng = engine();
    const { session, token } = await eng.createClaim({
      type: "project",
      targetManifest: { a: 1, b: [2] },
    });
    expect(token.startsWith("osc_clm_")).toBe(true);
    expect(session.targetManifestDigest.startsWith("sha256:")).toBe(true);
    expect(session.state).toBe("pending");
  });

  it("rejects token replay after completion", async () => {
    const eng = engine();
    const { id, token, complete } = await reviewed(eng);
    const { session } = await complete("prn_winner");
    expect(session.state).toBe("completed");
    await expect(eng.presentClaim(id, token)).rejects.toBeInstanceOf(
      DomainError,
    );
  });

  it("expires via injected clock", async () => {
    let now = fixtures.now.getTime();
    const eng = engine(() => new Date(now));
    const created = await eng.createClaim({
      type: "project",
      targetManifest: { x: 1 },
      ttlMs: 1000,
    });
    now += 2000;
    const attempt = eng.presentClaim(created.session.id, created.token);
    await expectCode(attempt, "EXPIRED");
  });

  it("enforces partial claim dependency closure", async () => {
    const { complete } = await reviewed(engine(), bundle({ targets: [] }), {
      acceptedItemIds: ["ci_resource"],
    });
    const attempt = complete("prn_x", { acceptedItemIds: ["ci_resource"] });
    await expectCode(attempt, "DEPENDENCY_CLOSURE");
  });

  it("concurrent completion: exactly one winner via version CAS", async () => {
    const eng = engine(fixedClock);
    const { id, complete } = await reviewed(eng, bundle({ t: 1 }));
    const decision = { acceptedItemIds: both() };
    const results = await Promise.all([
      complete("prn_a", decision),
      complete("prn_b", decision),
    ]);
    expect(results.filter((r) => r.won)).toHaveLength(1);
    expect(results.filter((r) => !r.won)).toHaveLength(1);
    const completedByPrincipalId = results[0].won ? "prn_a" : "prn_b";
    for (const { session } of results)
      expect(session).toMatchObject({
        state: "completed",
        completedByPrincipalId,
      });
    expect((await eng.get(id))?.version).toBeGreaterThanOrEqual(5);
  });

  // Item rows are the record of what was accepted, so the decision that lost the
  // swap must not be the one written against them.
  it("leaves items matching the decision that won", async () => {
    const eng = engine(fixedClock);
    const { id, complete } = await reviewed(eng);
    const results = await Promise.all([
      complete("prn_both"),
      complete("prn_project_only", { acceptedItemIds: ["ci_project"] }),
    ]);
    const winners = results.filter((r) => r.won);
    expect(winners).toHaveLength(1);
    const principal = winners[0]?.session.completedByPrincipalId;
    const accepted = new Set(
      principal === "prn_both" ? both() : ["ci_project"],
    );
    const items = await eng.getItems(id);
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item.state).toBe(accepted.has(item.id) ? "accepted" : "rejected");
    }
  });

  // The session swap and the item rows are two writes. A completion that stopped
  // between them must not report success on retry while items say nothing.
  it("settles items on retry after the item write was lost", async () => {
    const store = new MemoryClaimStore();
    const eng = engine(fixedClock, store);
    const decision = { acceptedItemIds: both() };
    const { id, complete } = await reviewed(eng, undefined, decision);
    const finish = () => complete("prn_owner");

    // The write of the item rows never lands.
    const write = vi
      .spyOn(store, "putItems")
      .mockRejectedValue(new Error("storage went away"));
    await expect(finish()).rejects.toThrow("storage went away");
    const items = await eng.getItems(id);
    expect(items).toHaveLength(2);
    expect(items.every((item) => item.state === "pending")).toBe(true);
    write.mockRestore();
    expect((await finish()).won).toBe(true);
    const settled = await eng.getItems(id);
    expect(settled.map((item) => item.state)).toEqual(["accepted", "accepted"]);
  });

  // Same items, different destination: reporting the recorded completion as this
  // caller's success would say ownership went where it did not.
  it("refuses a replay that names a different destination", async () => {
    const { complete } = await reviewed();
    const send = (principalId: string, acceptedItemIds = both()) =>
      complete("prn_same", { acceptedItemIds, destination: { principalId } });
    expect((await send("prn_a")).won).toBe(true);
    await expectCode(send("prn_b"), "CONFLICT");
    expect((await send("prn_a", both().reverse())).won).toBe(true);
  });

  it("idempotent complete returns recorded result", async () => {
    const { complete } = await reviewed();
    const decision = { acceptedItemIds: both(), idempotencyKey: "k1" };
    const first = await complete("prn_same", decision);
    const second = await complete("prn_same", decision);
    expect(first.won).toBe(true);
    expect(second.won).toBe(true);
    expect(second.session.completedByPrincipalId).toBe("prn_same");
  });
});

describe("MemoryClaimStore", () => {
  const project = (): CreateClaimInput => ({
    type: "project",
    targetManifest: { a: 1 },
  });
  async function stored(input = project()) {
    const store = new MemoryClaimStore();
    const { session } = await engine(fixedClock, store).createClaim(input);
    const current = await store.get(session.id);
    if (!current) throw new Error("claim missing");
    return { store, id: session.id, current };
  }

  it("rejects creating a claim whose id already exists", async () => {
    const eng = engine(fixedClock);
    const input = { ...project(), publicId: "pub_duplicate" };
    await eng.createClaim(input);
    await expectCode(eng.createClaim(input), "CONFLICT");
  });

  it("throws NOT_FOUND when swapping a claim that does not exist", async () => {
    const store = new MemoryClaimStore();
    const id = "clm_ghost";
    const swap = store.compareAndSwap(id, 1, {
      ...project(),
      id,
      state: "pending",
      tokenDigest: new Uint8Array(0),
      targetManifestDigest: "sha256:ghost",
      createdAt: fixtures.now,
      expiresAt: new Date(fixtures.now.getTime() + 600_000),
      version: 1,
    });
    await expectCode(swap, "NOT_FOUND");
  });

  it("refuses a swap that changes the immutable manifest digest", async () => {
    const { store, id, current } = await stored();
    const swap = store.compareAndSwap(id, current.version, {
      ...current,
      targetManifestDigest: "sha256:tampered",
    });
    await expectCode(swap, "IMMUTABLE_FIELD");
    expect(await store.get(id)).toEqual(current);
  });

  it("loses the swap when the expected version is stale", async () => {
    const { store, id, current } = await stored();
    const result = await store.compareAndSwap(id, 99, {
      ...current,
      version: current.version + 1,
    });
    expect(result.won).toBe(false);
    expect(result.session.version).toBe(current.version);
  });

  it("returns an empty item list for unknown claims", async () => {
    const store = new MemoryClaimStore();
    expect(await store.getItems("clm_ghost")).toEqual([]);
  });

  it("round-trips items written through putItems", async () => {
    const store = new MemoryClaimStore();
    const items = fixtures.claimItems("clm_items");
    await store.putItems("clm_items", items);
    const fetched = await store.getItems("clm_items");
    expect(fetched.map((item) => item.id)).toEqual(both());
  });

  it("hands out defensive copies so callers cannot mutate stored rows", async () => {
    const { store, id, current } = await stored(
      bundle({ a: 1 }, "placeholder"),
    );
    current.state = "revoked";
    expect((await store.get(id))?.state).toBe("pending");
    const [first] = await store.getItems(id);
    if (!first) throw new Error("items missing");
    first.state = "accepted";
    const saved = await store.getItems(id);
    expect(saved[0]?.state).toBe("pending");
  });
});
