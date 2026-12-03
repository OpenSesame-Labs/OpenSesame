import { createServer } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { virtualFetchOverHttp } from "./vnet.js";
import { WasmRelayProvider } from "./wasm-provider.js";

afterEach(() => vi.unstubAllGlobals());

/**
 * A relay that accepts every request and never answers it; like `fetch`,
 * it only settles when its signal aborts, notifying `onAbort`.
 */
function neverAnsweringRelay(onAbort?: () => void) {
  return vi.fn(
    (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          onAbort?.();
          reject(init.signal?.reason);
        });
      }),
  );
}

describe("WASM relay lifecycle", () => {
  it.each(["cloudflare", "vercel"] as const)(
    "asks a per-run %s relay to close, abandons the unanswered request, then deletes it",
    async (anonymousRelay) => {
      const events: string[] = [];
      const fetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        events.push("relay close requested");
        init?.signal?.addEventListener("abort", () =>
          events.push("relay close abandoned"),
        );
        return new Promise<Response>(() => {});
      });
      vi.stubGlobal("fetch", fetch);
      const provider = new WasmRelayProvider({
        anonymousRelay,
        relayCloseTimeoutMs: 20,
        deployRelay: async () => ({
          relayUrl: "https://relay.example.test",
          relayToken: "token",
          close: async () => {
            events.push("deployment deleted");
          },
        }),
      });
      const sandbox = await provider.allocate({
        origin: "https://example.test",
      });
      await sandbox.close();
      expect(fetch).toHaveBeenCalledOnce();
      expect(fetch).toHaveBeenCalledWith(
        "https://relay.example.test/close",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ sessionId: sandbox.session }),
          signal: expect.any(AbortSignal),
        }),
      );
      expect(events).toEqual([
        "relay close requested",
        "relay close abandoned",
        "deployment deleted",
      ]);
    },
    1_000,
  );

  it.each(["unreachable", "refusing"] as const)(
    "deletes a per-run deployment when its relay is %s for the close",
    async (relay) => {
      const close = vi.fn(async () => {});
      let signal: AbortSignal | null | undefined;
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
          signal = init?.signal;
          if (relay === "unreachable") throw new Error("relay is unavailable");
          return new Response("unauthorized", { status: 401 });
        }),
      );
      const provider = new WasmRelayProvider({
        anonymousRelay: "vercel",
        deployRelay: async () => ({
          relayUrl: "https://relay.example.test",
          relayToken: "token",
          close,
        }),
      });
      const sandbox = await provider.allocate({
        origin: "https://example.test",
      });
      await expect(sandbox.close()).resolves.toBeUndefined();
      expect(close).toHaveBeenCalledOnce();
      // A request the relay already settled is left alone.
      expect(signal?.aborted).toBe(false);
    },
  );

  it("reports an external relay that never confirms the session close, abandoning the request", async () => {
    let abandoned = false;
    vi.stubGlobal(
      "fetch",
      neverAnsweringRelay(() => {
        abandoned = true;
      }),
    );
    const provider = new WasmRelayProvider({
      relayUrl: "https://relay.example.test",
      relayToken: "token",
      relayCloseTimeoutMs: 20,
    });
    const sandbox = await provider.allocate({
      origin: "https://example.test",
    });
    await expect(sandbox.close()).rejects.toThrow(
      "did not confirm the session close",
    );
    expect(abandoned).toBe(true);
  }, 1_000);

  it("reports the timeout, not the abort, when the close promise rejects as soon as its signal aborts", async () => {
    const closeSession = vi.fn(
      (_sessionId: string, signal?: AbortSignal) =>
        new Promise<void>((_resolve, reject) => {
          signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    const provider = new WasmRelayProvider({
      virtualFetch: Object.assign(
        async () => ({ status: 200, url: "", headers: {}, bodyText: "" }),
        { closeSession },
      ),
      relayCloseTimeoutMs: 20,
    });
    const sandbox = await provider.allocate({
      origin: "https://example.test",
    });
    await expect(sandbox.close()).rejects.toThrow(
      "did not confirm the session close",
    );
    const signal = closeSession.mock.calls[0]?.[1];
    expect(signal?.aborted).toBe(true);
    expect(signal?.reason).toMatchObject({
      message: "virtual network relay did not confirm the session close",
    });
  }, 1_000);

  it.each([
    ["never-confirming", 200, "did not confirm the session close"],
    ["refused", 401, "refused (401)"],
  ])(
    "releases the socket of a %s /close whose body stalls after the headers",
    async (_answer, status, message) => {
      let socketClosed = false;
      // Headers and a first chunk, then silence: `fetch` has its response,
      // but the response never finishes.
      const relay = createServer((_request, response) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.write("{");
      });
      relay.on("connection", (socket) => {
        socket.on("close", () => {
          socketClosed = true;
        });
      });
      await new Promise<void>((resolve) =>
        relay.listen(0, "127.0.0.1", resolve),
      );
      const { port } = z.object({ port: z.number() }).parse(relay.address());
      try {
        const provider = new WasmRelayProvider({
          relayUrl: `http://127.0.0.1:${port}`,
          relayToken: "token",
          relayCloseTimeoutMs: 20,
        });
        const sandbox = await provider.allocate({
          origin: "https://example.test",
        });
        await expect(sandbox.close()).rejects.toThrow(message);
        // The unfinished response must not keep its socket.
        await expect.poll(() => socketClosed).toBe(true);
      } finally {
        relay.closeAllConnections();
        await new Promise<void>((resolve) => relay.close(() => resolve()));
      }
    },
  );

  it("rejects a relay close timeout that is not a positive bounded integer", () => {
    for (const relayCloseTimeoutMs of [0, 1.5, 30_001])
      expect(() => new WasmRelayProvider({ relayCloseTimeoutMs })).toThrow(
        "invalid relay close timeout",
      );
  });

  it("still closes an externally managed session and reports failures", async () => {
    const closeSession = vi.fn(async () => {
      throw new Error("session close failed");
    });
    const provider = new WasmRelayProvider({
      virtualFetch: Object.assign(
        async () => ({ status: 200, url: "", headers: {}, bodyText: "" }),
        { closeSession },
      ),
    });
    const sandbox = await provider.allocate({
      origin: "https://example.test",
      session: "external-session",
    });
    await expect(sandbox.close()).rejects.toThrow("session close failed");
    expect(closeSession).toHaveBeenCalledWith(
      "external-session",
      expect.any(AbortSignal),
    );
  });

  it("deletes a deployment if its relay URL is invalid", async () => {
    const close = vi.fn(async () => {});
    const provider = new WasmRelayProvider({
      anonymousRelay: "vercel",
      deployRelay: async () => ({
        relayUrl: "http://relay.example.test",
        relayToken: "token",
        close,
      }),
    });
    await expect(
      provider.allocate({ origin: "https://example.test" }),
    ).rejects.toThrow("requires HTTPS");
    expect(close).toHaveBeenCalledOnce();
  });

  it("discards the client-carried cookie jar without a network request", async () => {
    const jarSchema = z.record(z.string(), z.record(z.string(), z.string()));
    const bodySchema = z.object({ jar: jarSchema });
    const jars: z.infer<typeof jarSchema>[] = [];
    vi.stubGlobal(
      "fetch",
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        jars.push(bodySchema.parse(JSON.parse(String(init?.body))).jar);
        return Response.json({
          status: 200,
          url: "https://example.test",
          headers: {},
          bodyText: "",
          jar: { "https://example.test": { session: "secret" } },
        });
      },
    );
    const fetch = virtualFetchOverHttp("https://relay.example.test", "token");
    const request = {
      sessionId: "session",
      url: "https://example.test",
      method: "GET",
    };
    await fetch(request);
    await fetch(request);
    fetch.discardSession("session");
    await fetch(request);
    expect(jars).toEqual([
      {},
      { "https://example.test": { session: "secret" } },
      {},
    ]);
  });

  it("hands the close signal to the /close request and surfaces its abandonment", async () => {
    const controller = new AbortController();
    const relay = neverAnsweringRelay();
    let requested: RequestInit | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        requested = init;
        return relay(input, init);
      }),
    );
    const fetch = virtualFetchOverHttp("https://relay.example.test", "token");
    const { closeSession } = fetch;
    if (!closeSession) throw new Error("relay client has no close RPC");
    const closed = closeSession("session", controller.signal);
    expect(requested?.signal).toBe(controller.signal);
    controller.abort();
    await expect(closed).rejects.toMatchObject({ name: "AbortError" });
  });

  it("does not answer the /close RPC on its response headers alone", async () => {
    const controller = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = new ReadableStream<Uint8Array>({
          start(stream) {
            stream.enqueue(new TextEncoder().encode("{"));
            init?.signal?.addEventListener("abort", () =>
              stream.error(init.signal?.reason),
            );
          },
        });
        return new Response(body, { status: 200 });
      }),
    );
    const fetch = virtualFetchOverHttp("https://relay.example.test", "token");
    const { closeSession } = fetch;
    if (!closeSession) throw new Error("relay client has no close RPC");
    let state = "pending";
    const closed = closeSession("session", controller.signal).then(
      () => {
        state = "closed";
      },
      () => {
        state = "aborted";
      },
    );
    // The headers and a first chunk have arrived; the relay never ends the body.
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(state).toBe("pending");
    controller.abort();
    await closed;
    expect(state).toBe("aborted");
  });
});
