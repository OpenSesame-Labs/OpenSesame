/** @vitest-environment node */

import { ok } from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { setImmediate } from "node:timers/promises";
import { overlapCast } from "@opensesame/os-domain";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { freePort, listenOnLoopback, onFreePort } from "./free-port.js";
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

describe("binding a loopback port under contention", () => {
  function probe() {
    const server = createServer();
    onTestFinished(async () => {
      if (server.listening) await server[Symbol.asyncDispose]();
    });
    return server;
  }

  async function bind(port: number) {
    const server = probe();
    await once(server.listen(port, "127.0.0.1"), "listening");
    expect(server.listening).toBe(true);
    const address = server.address();
    ok(address instanceof Object && "port" in address);
    return address.port;
  }

  it("gives back a port that can be listened on", async () => {
    const port = await freePort();
    expect(await bind(port)).toBe(port);
  });

  it("rejects when a probe cannot bind instead of hanging", async () => {
    const port = await bind(0);
    await expect(listenOnLoopback(probe(), port)).rejects.toMatchObject({
      code: "EADDRINUSE",
    });
  });

  it("takes another port when the first is gone by the time we bind", async () => {
    const stolen = await bind(await freePort());
    // Force a real collision once, then bind the port the retry offers.
    const attempt = vi.fn(bind).mockImplementationOnce(() => bind(stolen));
    expect(await onFreePort(attempt)).not.toBe(stolen);
  });

  it("rethrows anything that is not the port being taken", async () => {
    const message = "the issuer is not a URL";
    const attempt = vi.fn(bind).mockRejectedValue(new Error(message));
    await expect(onFreePort(attempt)).rejects.toThrow(message);
    expect(attempt).toHaveBeenCalledOnce();
  });

  it("gives up rather than looping forever, and says why", async () => {
    const code = "EADDRINUSE";
    const taken = Object.assign(new Error(`listen ${code}`), { code });
    const attempt = vi.fn(bind).mockRejectedValue(taken);
    await expect(onFreePort(attempt)).rejects.toThrow(
      /no free loopback port after \d+ attempts/,
    );
    expect(attempt).toHaveBeenCalledTimes(10);
  });
});
