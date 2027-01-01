import { DomainError, fixtures } from "@opensesame/os-domain";
import { describe, expect, it } from "vitest";
import {
  ClaimEngine,
  type CompleteDecision,
  type CreateClaimInput,
  MemoryClaimStore,
} from "../index.js";

const fixedClock = () => fixtures.now;
const both = () => ["ci_project", "ci_resource"];

function engine(clock?: () => Date, store = new MemoryClaimStore()) {
  return new ClaimEngine({
    pepper: fixtures.pepper,
    store,
    ...(clock ? { clock } : undefined),
  });
}

function bundle(
  targetManifest: CreateClaimInput["targetManifest"],
): CreateClaimInput {
  return {
    type: "resource_bundle",
    targetManifest,
    items: fixtures.claimItems("x"),
  };
}

async function reviewed(
  eng = engine(),
  input: CreateClaimInput = {
    type: "resource_bundle",
    targetManifest: { targets: [{ id: "prj_temp_001" }] },
    creatorPrincipalId: "prn_creator",
    items: fixtures.claimItems("placeholder"),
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
    await expect(
      eng.presentClaim(created.session.id, created.token),
    ).rejects.toMatchObject({ code: "EXPIRED" });
  });

  it("enforces partial claim dependency closure", async () => {
    const { complete } = await reviewed(engine(), bundle({ targets: [] }), {
      acceptedItemIds: ["ci_resource"],
    });
    await expect(
      complete("prn_x", { acceptedItemIds: ["ci_resource"] }),
    ).rejects.toMatchObject({ code: "DEPENDENCY_CLOSURE" });
  });

  it("concurrent completion: exactly one winner via version CAS", async () => {
    const eng = engine(fixedClock);
    const { id, complete } = await reviewed(eng, bundle({ t: 1 }));
    const decision = { acceptedItemIds: both() };
    const results = await Promise.all([
      complete("prn_a", decision),
      complete("prn_b", decision),
    ]);
    const winners = results.filter((r) => r.won);
    const losers = results.filter((r) => !r.won);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    const winner = winners[0]?.session;
    const loser = losers[0]?.session;
    expect(winner?.state).toBe("completed");
    expect(loser?.state).toBe("completed");
    expect(winner?.completedByPrincipalId).toBe(
      results[0].won ? "prn_a" : "prn_b",
    );
    expect(loser?.completedByPrincipalId).toBe(winner?.completedByPrincipalId);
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
    const putItems = store.putItems.bind(store);
    store.putItems = async () => {
      throw new Error("storage went away");
    };
    await expect(finish()).rejects.toThrow("storage went away");
    const items = await eng.getItems(id);
    expect(items).toHaveLength(2);
    expect(items.every((item) => item.state === "pending")).toBe(true);
    store.putItems = putItems;
    expect((await finish()).won).toBe(true);
    for (const item of await eng.getItems(id))
      expect(item.state).toBe("accepted");
  });

  // Same items, different destination: reporting the recorded completion as this
  // caller's success would say ownership went where it did not.
  it("refuses a replay that names a different destination", async () => {
    const { complete } = await reviewed();
    const send = (principalId: string, acceptedItemIds = both()) =>
      complete("prn_same", { acceptedItemIds, destination: { principalId } });
    expect((await send("prn_a")).won).toBe(true);
    await expect(send("prn_b")).rejects.toMatchObject({ code: "CONFLICT" });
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
