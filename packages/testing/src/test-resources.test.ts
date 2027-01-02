import { ok } from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { overlapCast } from "@opensesame/os-domain";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  PINNED_POSTGRES_IMAGE,
  startEphemeralPostgres,
} from "./postgres-testcontainer.js";
import { TestResourceScope, withTestResources } from "./test-resources.js";

const closeSpy = () => vi.fn(async () => {});
const fail = (error: Error) => () => {
  throw error;
};

describe("test resource scope", () => {
  it("closes resources in reverse order after a successful test", async () => {
    const closed: string[] = [];
    const value = await withTestResources(async (scope) => {
      const first = { close: () => void closed.push("first"), value: 42 };
      expect(scope.use(first)).toBe(first);
      scope.use({ close: async () => void closed.push("second") });
      return first.value;
    });
    expect(value).toBe(42);
    expect(closed).toEqual(["second", "first"]);
  });

  it("closes resources acquired before setup or the test fails", async () => {
    const failure = new Error("setup failed");
    const close = vi.fn();
    const run = withTestResources((scope) => {
      scope.use({ close });
      throw failure;
    });
    await expect(run).rejects.toBe(failure);
    expect(close).toHaveBeenCalledOnce();
  });

  it("waits for a concurrent startup to finish and closes it after another fails", async () => {
    const failure = new Error("startup failed");
    const close = vi.fn();
    const run = withTestResources((scope) => {
      const slow = scope.acquire(async () => {
        // Keep this startup pending through the sibling's rejection and cleanup.
        await setImmediate();
        return { close };
      });
      return Promise.all([slow, scope.acquire(fail(failure))]);
    });
    await expect(run).rejects.toBe(failure);
    expect(close).toHaveBeenCalledOnce();
  });

  it("continues cleanup after failures and preserves the test error", async () => {
    const testError = new Error("test failed");
    const first = new Error("first close failed");
    const second = new Error("second close failed");
    const run = withTestResources((scope) => {
      for (const error of [first, second]) scope.use({ close: fail(error) });
      throw testError;
    });
    const caught = await run.catch((error: Error) => error);
    ok(caught instanceof AggregateError);
    expect(caught.errors[0]).toBe(testError);
    expect(caught.errors[1]).toBeInstanceOf(AggregateError);
    expect(caught.errors[1].errors).toEqual([second, first]);
  });

  it("closes only once and refuses registrations after cleanup begins", async () => {
    const scope = new TestResourceScope();
    const resource = scope.use({ close: closeSpy() });
    expect(() => scope.use(scope)).toThrow(/cannot own itself/);
    expect(() => scope.use(resource)).toThrow(/already registered/);
    const firstClose = scope.close();
    expect(scope.close()).toBe(firstClose);
    expect(() => scope.use({ close: () => {} })).toThrow(/closed/);
    await firstClose;
    await scope.close();
    expect(resource.close).toHaveBeenCalledOnce();
  });
});

describe("postgres testcontainer defaults", () => {
  it("pins the postgres image by digest", () => {
    expect(PINNED_POSTGRES_IMAGE).toMatch(
      /^postgres:16-alpine@sha256:[a-f0-9]{64}$/u,
    );
  });

  it("returns the adapter connection URI and stops once for concurrent cleanup", async () => {
    const uri = "postgres://test:test@127.0.0.1:15432/test";
    const getConnectionUri = vi.fn(() => uri);
    const stop = closeSpy();
    const start = vi
      .spyOn(PostgreSqlContainer.prototype, "start")
      .mockResolvedValue(overlapCast({ getConnectionUri, stop }));
    onTestFinished(() => start.mockRestore());
    const result = await startEphemeralPostgres();
    expect(result.databaseUrl).toBe(uri);
    await Promise.all([result.close(), result.stop(), result.close()]);
    for (const method of [start, getConnectionUri, stop])
      expect(method).toHaveBeenCalledOnce();
  });
});
