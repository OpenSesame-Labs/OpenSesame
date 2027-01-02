import { getEventListeners } from "node:events";
import {
  composeStubFetch,
  createHostApiStub,
} from "@opensesame/api-client/testkit";
import type { JsonObject } from "@opensesame/os-domain";
import { withTestResources } from "@opensesame/testing";
import { describe, expect, it, onTestFinished } from "vitest";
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

async function checkCancellation(transport: Transport, action: Action) {
  const host = stub();
  const direct = transport === "direct";
  const fetcher = direct ? host.fetchImpl : composeStubFetch(host);
  const path = direct ? "/health/live" : "/stalled";
  const controller = new AbortController();
  let listeners = 0;
  let failLate = (_error: Error) => {};
  const stalled = new Promise<Response>((_, reject) => {
    failLate = reject;
  });
  const started = new Promise<AbortSignal>((announce) => {
    host.route("GET", path, ({ signal }) => {
      listeners = listenerCount(signal);
      announce(signal);
      return stalled;
    });
  });
  const init =
    direct && action !== "abort" ? undefined : { signal: controller.signal };
  const pending = fetcher(`${host.baseUrl}${path}`, init);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const signal = await started;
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
        baseUrl: host.baseUrl,
        fetchImpl: host.fetchImpl,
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
    const host = createHostApiStub("https://host.example.test/prefix/");
    host.route("GET", "/health/live", () => new Response("ok"));
    const client = createApiClient({
      baseUrl: host.baseUrl,
      fetchImpl: host.fetchImpl,
    });
    try {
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
    } finally {
      await host.close();
    }
  });

  it("contract: can script a denial and a successful response for separate clients", async () => {
    const host = createHostApiStub();
    host.route("GET", "/api/v1/connections", (request) =>
      request.headers.get("authorization") === "Bearer allowed-for-this-test"
        ? Response.json({ connections: [] })
        : Response.json({ error: "forbidden" }, { status: 403 }),
    );
    const client = (accessToken: string) =>
      createApiClient({
        baseUrl: host.baseUrl,
        fetchImpl: host.fetchImpl,
        accessToken,
      });
    try {
      await expect(
        client("allowed-for-this-test").listConnections(),
      ).resolves.toEqual({
        connections: [],
      });
      await expect(
        client("denied-for-this-test").listConnections(),
      ).rejects.toThrow("connections_failed:403:forbidden");
    } finally {
      await host.close();
    }
  });

  it("contract: passes query parameters and request bodies to the handler", async () => {
    const host = createHostApiStub();
    host.route("get", "/api/v1/sync-targets", (request) => {
      expect(new URL(request.url).searchParams.get("project_id")).toBe("a/b");
      return Response.json({ sync_targets: [] });
    });
    const client = createApiClient({
      baseUrl: host.baseUrl,
      fetchImpl: host.fetchImpl,
    });
    try {
      await expect(
        client.listSyncTargets({ projectId: "a/b" }),
      ).resolves.toEqual({
        sync_targets: [],
      });
      expect(() =>
        host.route("GET", "/api/v1/sync-targets", () => new Response()),
      ).toThrow("duplicate_host_stub_route");
      expect(() =>
        host.route("GET", "/path?query=1", () => new Response()),
      ).toThrow("invalid_host_stub_route");
      expect(() =>
        host.route("GET", "/a/../path", () => new Response()),
      ).toThrow("invalid_host_stub_route");
    } finally {
      await host.close();
    }
  });

  it("chaos: reset isolates instances and invalidates a pending response", async () => {
    const first = createHostApiStub();
    const second = createHostApiStub();
    let release = () => {};
    let announce = () => {};
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      announce = resolve;
    });
    first.route("GET", "/health/live", async () => {
      announce();
      await waiting;
      return new Response("old");
    });
    second.route("GET", "/health/live", () => new Response("separate"));
    const a = createApiClient({
      baseUrl: first.baseUrl,
      fetchImpl: first.fetchImpl,
    });
    const b = createApiClient({
      baseUrl: second.baseUrl,
      fetchImpl: second.fetchImpl,
    });
    try {
      const pending = a.health();
      await started;
      first.reset();
      release();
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
    let called = false;
    host.route("GET", "/health/live", () => {
      called = true;
      return new Response("ok");
    });
    const controller = new AbortController();
    controller.abort();
    await expect(
      host.fetchImpl(`${host.baseUrl}/health/live`, {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(called).toBe(false);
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
    const recordSignal = (request: Request) => {
      seen.push({
        signal: request.signal,
        listeners: listenerCount(request.signal),
      });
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
  it("contract: reset leaves a response body already handed to the caller intact", () =>
    checkBody("composed", "/stream", "body"));

  it.each(["abort", "reset", "close"] as const)(
    "chaos: %s reaches a pending composed request and consumes a late failure",
    (action) => checkCancellation("composed", action),
  );
});
