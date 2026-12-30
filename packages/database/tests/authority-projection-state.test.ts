/**
 * INV-CONSISTENCY — Identity `authority_projection_state` fence.
 *
 * Mirrors Host `crates/storage/tests/authority_projection.rs` refusals:
 * absent denies, partial apply does not satisfy, cannot claim ahead of ledger,
 * never goes backwards, model id must match when required, errors stay dirty.
 */

import { beforeEach, describe, expect, it } from "vitest";
import {
  type AuthorityProjectionMark,
  PostgresAuthorityProjectionStateStore,
  createMemoryAuthorityProjectionStateStore,
} from "../src/repos/authority-projection-state.js";
import { authorityProjectionState } from "../src/schema/authority.js";
import { organizations } from "../src/schema/index.js";
import { makePrincipal } from "./factories.js";
import { type PgTestContext, usePgContext } from "./pg-harness.js";

const organizationId = "org:one";

function mark(revision: number): AuthorityProjectionMark {
  return {
    organizationId,
    subjectKind: "grant",
    subjectId: "grant:root",
    committedRevision: revision,
  };
}

async function dirtyMemoryStore(revision: number) {
  const store = createMemoryAuthorityProjectionStateStore();
  await store.markDirty(mark(revision));
  return store;
}

describe("AuthorityProjectionStateStore (INV-CONSISTENCY Identity fence)", () => {
  it("treats an absent projection as unknown and denies", async () => {
    const store = createMemoryAuthorityProjectionStateStore();
    expect(await store.projectionApplied(mark(1))).toBe(false);
  });

  it("satisfies a fence only after applying the required revision", async () => {
    const store = await dirtyMemoryStore(4);
    expect(await store.projectionApplied(mark(4))).toBe(false);

    expect(await store.recordApplied(mark(3), "model:1")).toBe(true);
    expect(await store.projectionApplied(mark(4))).toBe(false);

    expect(await store.recordApplied(mark(4), "model:1")).toBe(true);
    expect(await store.projectionApplied(mark(4))).toBe(true);
  });

  it("refuses to claim a revision the authority never committed", async () => {
    const store = await dirtyMemoryStore(2);
    expect(await store.recordApplied(mark(9), "model:1")).toBe(false);
    expect(await store.projectionApplied(mark(2))).toBe(false);
  });

  it("never moves applied revision backwards", async () => {
    const store = await dirtyMemoryStore(5);
    expect(await store.recordApplied(mark(5), "model:1")).toBe(true);
    expect(await store.recordApplied(mark(2), "model:1")).toBe(false);
    expect(await store.projectionApplied(mark(5))).toBe(true);
  });

  it("denies when the authorization model id does not match", async () => {
    const store = await dirtyMemoryStore(1);
    expect(await store.recordApplied(mark(1), "model:old")).toBe(true);
    expect(await store.projectionApplied(mark(1), "model:old")).toBe(true);
    expect(await store.projectionApplied(mark(1), "model:pinned")).toBe(false);
  });

  it("keeps the projection dirty after a recorded error", async () => {
    const store = await dirtyMemoryStore(2);
    expect(await store.recordError(mark(2), "openfga unavailable")).toBe(true);
    expect(await store.projectionApplied(mark(2))).toBe(false);
  });

  it("raises committed revision on dirty without lowering applied", async () => {
    const store = await dirtyMemoryStore(2);
    expect(await store.recordApplied(mark(2), "model:1")).toBe(true);
    await store.markDirty(mark(5));
    expect(await store.projectionApplied(mark(5))).toBe(false);
    expect(await store.projectionApplied(mark(2))).toBe(true);
  });
});

// Only a real DATABASE_URL exercises postgres-js serialization of Date in COALESCE.
describe("PostgresAuthorityProjectionStateStore", () => {
  let db: PgTestContext["db"];
  let store: PostgresAuthorityProjectionStateStore;
  usePgContext(async (ctx) => {
    db = ctx.db;
    const principal = await ctx.repos.principals.create(makePrincipal());
    const now = new Date();
    await db.insert(organizations).values({
      id: organizationId,
      slug: "one",
      displayName: "One",
      state: "active",
      createdBy: principal.id,
      createdAt: now,
      updatedAt: now,
    });
    store = new PostgresAuthorityProjectionStateStore(db);
  }, 60_000);
  beforeEach(async () => {
    await db.delete(authorityProjectionState);
  });

  async function dirtySince() {
    const [row] = await db.select().from(authorityProjectionState);
    return row?.dirtySince;
  }

  it("keeps the first dirty-since when it is marked dirty again", async () => {
    const first = new Date("2026-01-01");
    const later = new Date("2026-01-02");
    await store.markDirty(mark(1), first);
    await store.markDirty(mark(2), later);
    expect(await dirtySince()).toEqual(first);
    expect(await store.projectionApplied(mark(2))).toBe(false);
    expect(await store.recordApplied(mark(2), "model:1", later)).toBe(true);
    expect(await store.projectionApplied(mark(2), "model:1")).toBe(true);
  });

  it("records an error without clearing the dirty mark", async () => {
    await store.markDirty(mark(2));
    expect(await store.recordApplied(mark(2), "model:1")).toBe(true);
    const dirty = new Date("2026-02-01");
    await store.markDirty(mark(3), dirty);
    expect(
      await store.recordError(
        mark(3),
        "openfga unavailable",
        new Date("2026-02-02"),
      ),
    ).toBe(true);
    expect(await store.projectionApplied(mark(3))).toBe(false);
    expect(await dirtySince()).toEqual(dirty);
  });
});
