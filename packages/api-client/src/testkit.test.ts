import { getEventListeners } from "node:events";
import {
  type HostApiStub,
  composeStubFetch,
  createHostApiStub,
} from "@opensesame/api-client/testkit";
import type { JsonObject } from "@opensesame/os-domain";
import { withTestResources } from "@opensesame/testing";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createApiClient } from "./index.js";

type Transport = "direct" | "composed";
type Action = "abort" | "reset" | "close";

function stub(baseUrl?: string) {
  const host = createHostApiStub(baseUrl);
  onTestFinished(host.close);
  return host;
}

async function checkBody(transport: Transport, path: string, text: string) {
  const host = stub();
  const fetcher =
    transport === "direct" ? host.fetchImpl : composeStubFetch(host);
  const stream = new TransformStream<Uint8Array, Uint8Array>();
  host.route("GET", path, () => new Response(stream.readable));
  const response = await fetcher(`${host.baseUrl}${path}`);
  const body = response.text();
  host.reset();
  const writer = stream.writable.getWriter();
  await writer.write(new TextEncoder().encode(text));
  await writer.close();
  await expect(body).resolves.toBe(text);
}

const listenerCount = (signal: AbortSignal) =>
  getEventListeners(signal, "abort").length;

/** Wait for the request to enter the handler before disturbing it. */
function stall(host: HostApiStub, path: string) {
  return new Promise<{
    signal: AbortSignal;
    listeners: number;
    resolve: (value: Response) => void;
    reject: (error: Error) => void;
  }>((announce) => {
    const handler = ({ signal }: Request) =>
      new Promise<Response>((resolve, reject) => {
        const listeners = listenerCount(signal);
        announce({ signal, listeners, resolve, reject });
      });
    host.route("GET", path, handler);
  });
}

async function checkCancellation(transport: Transport, action: Action) {
  const host = stub();
  const direct = transport === "direct";
  const fetcher = direct ? host.fetchImpl : composeStubFetch(host);
  const path = direct ? "/health/live" : "/stalled";
  const controller = new AbortController();
  const started = stall(host, path);
  const init =
    direct && action !== "abort" ? undefined : { signal: controller.signal };
  const pending = fetcher(`${host.baseUrl}${path}`, init);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const { signal, listeners, reject: failLate } = await started;
  try {
    const reason = new Error("request canceled");
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, 1000);
    });
    const rejected = expect(Promise.race([pending, timeout])).rejects;
    const checked =
      action === "abort"
        ? direct
          ? rejected.toBe(reason)
          : rejected.toThrow(reason.message)
        : rejected.toThrow("host_stub_request_invalidated");
    if (action === "abort") controller.abort(reason);
    else await host[action]();
    await checked;
    if (direct && action !== "abort") {
      expect(signal).toBeDefined();
      expect(listeners).toBeGreaterThan(0);
      expect(listenerCount(signal)).toBe(listeners - 1);
    }
    // The losing handler must stay observed after cancellation.
    failLate(new Error("late handler failure"));
    await Promise.resolve();
  } finally {
    clearTimeout(timer);
    failLate(new Error("fixture cleanup"));
    await pending.catch(() => {});
  }
}

describe("Host API stub", () => {
  it("contract: drives a real client with explicitly scripted sync responses", async () => {
    await withTestResources(async (scope) => {
      const host = scope.use(createHostApiStub());
      const requests: { authorization: string | null; body: unknown }[] = [];
      const page = {
        blobs: [
          {
            id: "blob-a",
            epoch: 2,
            ciphertext_epoch: 1,
            ciphertext_b64: "AQID",
          },
        ],
        next_after: { epoch: 2, id: "blob-a" },
        has_more: false,
      };
      const reply = (data: JsonObject) => async (request: Request) => {
        requests.push({
          authorization: request.headers.get("authorization"),
          body: await request.json(),
        });
        return Response.json(data);
      };
      host.route("POST", "/api/v1/sync/push", reply({ accepted: 1 }));
      host.route(
        "POST",
        "/api/v1/sync/pull-page",
        reply({
          format: "opensesame-sync-page",
          version: 2,
          ...page,
        }),
      );
      const client = createApiClient({
        ...host,
        accessToken: "test-capability",
      });
      await expect(
        client.syncPush([{ id: "blob-a", epoch: 1, ciphertextB64: "AQID" }]),
      ).resolves.toEqual({ accepted: 1 });
      await expect(
        client.syncPull({ epoch: 0, deviceId: "device-a" }),
      ).resolves.toEqual({
        ...page,
        plaintext: null,
      });
      expect(requests).toEqual([
        {
          authorization: "Bearer test-capability",
          body: { blobs: [{ id: "blob-a", epoch: 1, ciphertext: [1, 2, 3] }] },
        },
        {
          authorization: "Bearer test-capability",
          body: {
            after: { epoch: 1, id: "" },
            device_id: "device-a",
            limit: 32,
          },
        },
      ]);
    });
  });

  it("adversarial: fails closed for unregistered routes, methods and foreign origins", async () => {
    const host = stub("https://host.example.test/prefix/");
    host.route("GET", "/health/live", () => new Response("ok"));
    const client = createApiClient(host);
    await expect(client.health()).resolves.toEqual({ ok: true, body: "ok" });
    await expect(client.whoami()).rejects.toThrow(
      "unhandled_host_stub_request",
    );
    await expect(
      host.fetchImpl(`${host.baseUrl}/health/live`, { method: "POST" }),
    ).rejects.toThrow("unhandled_host_stub_request");
    await expect(
      host.fetchImpl("https://elsewhere.example.test/health/live"),
    ).rejects.toThrow("host_stub_foreign_origin");
    await expect(
      host.fetchImpl("https://host.example.test/health/live"),
    ).rejects.toThrow("unhandled_host_stub_request");
  });

  it("contract: can script a denial and a successful response for separate clients", async () => {
    const host = stub();
    host.route("GET", "/api/v1/connections", (request) =>
      request.headers.get("authorization") === "Bearer allowed-for-this-test"
        ? Response.json({ connections: [] })
        : Response.json({ error: "forbidden" }, { status: 403 }),
    );
    const list = (accessToken: string) =>
      createApiClient({ ...host, accessToken }).listConnections();
    await expect(list("allowed-for-this-test")).resolves.toEqual({
      connections: [],
    });
    await expect(list("denied-for-this-test")).rejects.toThrow(
      "connections_failed:403:forbidden",
    );
  });

  it("contract: passes query parameters and request bodies to the handler", async () => {
    const host = stub();
    host.route("get", "/api/v1/sync-targets", (request) => {
      expect(new URL(request.url).searchParams.get("project_id")).toBe("a/b");
      return Response.json({ sync_targets: [] });
    });
    const client = createApiClient(host);
    await expect(client.listSyncTargets({ projectId: "a/b" })).resolves.toEqual(
      {
        sync_targets: [],
      },
    );
    expect(() =>
      host.route("GET", "/api/v1/sync-targets", () => new Response()),
    ).toThrow("duplicate_host_stub_route");
    for (const path of ["/path?query=1", "/a/../path"])
      expect(() => host.route("GET", path, () => new Response())).toThrow(
        "invalid_host_stub_route",
      );
  });

  it("chaos: reset isolates instances and invalidates a pending response", async () => {
    const first = createHostApiStub();
    const second = createHostApiStub();
    const started = stall(first, "/health/live");
    second.route("GET", "/health/live", () => new Response("separate"));
    const a = createApiClient(first);
    const b = createApiClient(second);
    try {
      const pending = a.health();
      const { resolve } = await started;
      first.reset();
      resolve(new Response("old"));
      await expect(pending).rejects.toThrow("host_stub_request_invalidated");
      await expect(a.health()).rejects.toThrow("unhandled_host_stub_request");
      await expect(b.health()).resolves.toEqual({ ok: true, body: "separate" });
      first.route("GET", "/health/live", () => new Response("new"));
      await expect(a.health()).resolves.toEqual({ ok: true, body: "new" });
    } finally {
      await Promise.all([first.close(), second.close()]);
    }
    await first.close();
    await expect(a.health()).rejects.toThrow("host_stub_closed");
    expect(() => first.reset()).toThrow("host_stub_closed");
  });

  it("contract: reset does not cancel a response body already given to a caller", () =>
    checkBody("direct", "/health/live", "old body"));

  it("adversarial: does not run a handler for an already aborted request", async () => {
    const host = stub();
    const handler = vi.fn(() => new Response("ok"));
    host.route("GET", "/health/live", handler);
    const controller = new AbortController();
    controller.abort();
    await expect(
      host.fetchImpl(`${host.baseUrl}/health/live`, {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("chaos: abort rejects a stalled handler and handles its late rejection", () =>
    checkCancellation("direct", "abort"));

  it.each(["reset", "close"] as const)(
    "chaos: %s immediately invalidates a stalled handler",
    (action) => checkCancellation("direct", action),
  );

  it("contract: removes abort listeners when a handler succeeds or fails", async () => {
    const host = stub();
    const seen: { signal: AbortSignal; listeners: number }[] = [];
    const failure = new Error("handler failed");
    const recordSignal = ({ signal }: Request) => {
      seen.push({ signal, listeners: listenerCount(signal) });
    };
    host.route("GET", "/ok", (request) => {
      recordSignal(request);
      return new Response("ok");
    });
    host.route("GET", "/error", (request) => {
      recordSignal(request);
      throw failure;
    });
    await host.fetchImpl(`${host.baseUrl}/ok`);
    await expect(host.fetchImpl(`${host.baseUrl}/error`)).rejects.toBe(failure);
    expect(seen).toHaveLength(2);
    for (const entry of seen) {
      expect(entry.listeners).toBeGreaterThan(0);
      expect(listenerCount(entry.signal)).toBe(entry.listeners - 1);
    }
  });
});

describe("composed service stubs", () => {
  it("contract: the real client reaches Host and daemon stubs without sharing its token", async () => {
    const host = stub();
    const daemon = stub("http://127.0.0.1:18790");
    host.route("POST", "/api/v1/sync/push", async (request) => {
      expect(request.headers.get("authorization")).toBe("Bearer test-only");
      expect(await request.json()).toEqual({
        blobs: [{ id: "blob-a", epoch: 1, ciphertext: [1, 2, 3] }],
      });
      return Response.json({ accepted: 1 });
    });
    daemon.route("GET", "/health", (request) => {
      expect(request.headers.get("authorization")).toBeNull();
      return Response.json({ ok: true, daemon: "test" });
    });
    const client = createApiClient({
      baseUrl: host.baseUrl,
      accessToken: "test-only",
      fetchImpl: composeStubFetch(host, daemon),
    });

    await expect(
      client.syncPush([{ id: "blob-a", epoch: 1, ciphertextB64: "AQID" }]),
    ).resolves.toEqual({ accepted: 1 });
    await expect(client.probeDaemon(daemon.baseUrl)).resolves.toEqual({
      available: true,
      url: daemon.baseUrl,
      health: { ok: true, daemon: "test" },
    });
  });

  it("adversarial: refuses unregistered and ambiguous origins without network fallback", async () => {
    const host = stub("https://example.test/prefix");
    const duplicate = stub("https://example.test/other");
    const nativeFetch = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("network fetch should never run"));
    onTestFinished(() => {
      nativeFetch.mockRestore();
    });
    expect(() => composeStubFetch(host, duplicate)).toThrow(
      "duplicate_stub_origin",
    );
    expect(() =>
      composeStubFetch({
        baseUrl: "http://outside.example",
        fetchImpl: host.fetchImpl,
      }),
    ).toThrow("invalid_stub_origin");
    const fetcher = composeStubFetch(host);
    await expect(
      fetcher("https://foreign.example.test/health"),
    ).rejects.toThrow("unhandled_stub_origin");
    await expect(fetcher("https://example.test/health")).rejects.toThrow(
      "unhandled_host_stub_request",
    );
    expect(nativeFetch).not.toHaveBeenCalled();
  });

  it("contract: resets and closes each service independently", async () => {
    const host = stub();
    const daemon = stub("http://127.0.0.1:18790");
    const fetcher = composeStubFetch(host, daemon);
    const health = async () =>
      (await fetcher(`${host.baseUrl}/health/live`)).text();
    const daemonHealth = async () =>
      (await fetcher(`${daemon.baseUrl}/health`)).text();
    host.route("GET", "/health/live", () => new Response("host"));
    daemon.route("GET", "/health", () => new Response("daemon"));
    expect(await health()).toBe("host");
    host.reset();
    await expect(health()).rejects.toThrow("unhandled_host_stub_request");
    expect(await daemonHealth()).toBe("daemon");
    await host.close();
    await expect(health()).rejects.toThrow("host_stub_closed");
    expect(await daemonHealth()).toBe("daemon");
  });

  it("contract: reset leaves a response body already handed to the caller intact", () =>
    checkBody("composed", "/stream", "body"));

  it.each(["abort", "reset", "close"] as const)(
    "chaos: %s reaches a pending composed request and consumes a late failure",
    (action) => checkCancellation("composed", action),
  );
});
