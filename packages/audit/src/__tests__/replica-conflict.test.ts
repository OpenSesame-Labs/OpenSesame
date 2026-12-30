import type { AuditEvent } from "@opensesame/os-domain";
import { describe, expect, it, vi } from "vitest";
import { appendAuditEvent } from "../append.js";
import {
  AUDIT_CHAIN_GENESIS,
  createChainedAuditSink,
  verifyAuditChain,
} from "../chain.js";
import { isAuditPredecessorConflict } from "../conflict.js";

function wrappedConflict(constraint = "audit_events_previous_digest_uidx") {
  return new Error("query rejected", {
    cause: Object.assign(new Error("unique violation"), {
      code: "23505",
      constraint,
    }),
  });
}

it("unwraps only the exact predecessor constraint and bounds cause traversal", () => {
  expect(isAuditPredecessorConflict(wrappedConflict())).toBe(true);
  expect(isAuditPredecessorConflict(wrappedConflict("audit_events_pkey"))).toBe(
    false,
  );
  expect(
    isAuditPredecessorConflict(
      Object.assign(new Error("conflict"), {
        code: "23505",
        constraint_name: "audit_events_previous_digest_uidx",
      }),
    ),
  ).toBe(true);
  const cycle = new Error("cyclic cause");
  cycle.cause = cycle;
  expect(isAuditPredecessorConflict(cycle)).toBe(false);
});

it("relinks contending replica writes without losing, forking, or reordering stored events", async () => {
  const rows: AuditEvent[] = [];
  const tip = () => rows.at(-1)?.digest ?? AUDIT_CHAIN_GENESIS;
  const shared = {
    async append(event: AuditEvent) {
      await Promise.resolve();
      if (event.previousDigest !== tip()) throw wrappedConflict();
      rows.push(event);
      return event;
    },
  };
  const writers = Array.from({ length: 8 }, () =>
    createChainedAuditSink(shared, { tip: async () => tip() }),
  );
  await Promise.all(
    writers.map((writer, index) =>
      appendAuditEvent(writer, {
        id: `replica-${index}`,
        eventType: "replica.append",
        outcome: "succeeded",
      }),
    ),
  );
  expect(rows).toHaveLength(8);
  expect(new Set(rows.map((row) => row.id)).size).toBe(8);
  expect(verifyAuditChain(rows).ok).toBe(true);
});

it("fails closed after bounded predecessor contention without advancing the local tip", async () => {
  let attempts = 0;
  const sink = createChainedAuditSink(
    {
      append: async () => {
        attempts++;
        throw wrappedConflict();
      },
    },
    { tip: async () => AUDIT_CHAIN_GENESIS },
  );
  await expect(
    appendAuditEvent(sink, { eventType: "contention", outcome: "denied" }),
  ).rejects.toThrow("query rejected");
  expect(attempts).toBe(32);
  expect(sink.tip()).toBe(AUDIT_CHAIN_GENESIS);
});

/** What a sealed store raises for a newest row that will not open (ADR 0157). */
class Unreadable extends Error {
  readonly code = "event_unreadable";
}

describe("a chain whose newest row will not open", () => {
  function fixture(error: Error) {
    const rows: AuditEvent[] = [];
    const tip = vi.fn<() => Promise<string>>().mockRejectedValue(error);
    const sink = createChainedAuditSink(
      {
        async append(event) {
          rows.push(event);
          return event;
        },
      },
      { tip },
    );
    const append = (eventType = "a.one") =>
      appendAuditEvent(sink, { eventType, outcome: "succeeded" });
    return { rows, append, tip };
  }

  it("refuses to append rather than restart at genesis", async () => {
    const { rows, append } = fixture(
      new Unreadable("a sealed audit payload could not be opened"),
    );
    await expect(append()).rejects.toBeInstanceOf(Unreadable);
    expect(rows).toHaveLength(0);
  });

  it("reads the tip again on the next append, never assuming genesis", async () => {
    const { rows, append, tip } = fixture(new Unreadable("unreadable"));
    await expect(append()).rejects.toBeInstanceOf(Unreadable);
    tip.mockResolvedValue("recovered-tip");
    await append("a.two");
    expect(tip).toHaveBeenCalledTimes(2);
    expect(rows[0]?.previousDigest).toBe("recovered-tip");
    expect(rows[0]?.previousDigest).not.toBe(AUDIT_CHAIN_GENESIS);
  });

  it.each([
    new Error("store unavailable"),
    Object.assign(new Error("connect refused"), { code: "ECONNREFUSED" }),
  ])("still tolerates an ordinary read failure: %s", async (failure) => {
    const { rows, append } = fixture(failure);
    await append();
    expect(rows[0]?.previousDigest).toBe(AUDIT_CHAIN_GENESIS);
  });
});
