import { afterEach, expect, it, vi } from "vitest";
import {
  type HttpMiddleware,
  composeHttp,
  installNetwork,
  observeNative,
  observeNetwork,
  retryTransientRead,
  subscribeNativeNetwork,
  subscribeNetwork,
} from "./network-transport.js";

afterEach(() => {
  vi.useRealTimers();
});

it("routes captured SDK calls through the same middleware and trusted host adapter", async () => {
  const native = vi.fn(async () => new Response("native"));
  const platform = { fetch: native };
  const events: string[] = [];
  const layer =
    (name: string): HttpMiddleware =>
    (next) =>
    async (input, init) => {
      events.push(name);
      const response = await next(input, init);
      events.push(name);
      return response;
    };
  const response = new Response("proxied");
  const transport = vi.fn(async () => response);
  const observe = vi.fn();
  installNetwork(platform, {
    transport,
    observe,
    middleware: [layer("outer"), layer("inner")],
  });
  const sdk: typeof fetch = platform.fetch.bind(platform);
  installNetwork(platform, {});
  const init = {
    method: "POST",
    body: "private",
    redirect: "error" as const,
    signal: new AbortController().signal,
  };
  const url = "https://example.test/hidden?private";
  const request = new Request(url);
  const send: typeof fetch = sdk;
  expect(await send(request, init)).toBe(response);
  expect(events).toEqual(["outer", "inner", "inner", "outer"]);
  expect(transport).toHaveBeenCalledExactlyOnceWith(request, init);
  expect(native).not.toHaveBeenCalled();
  expect(observe).toHaveBeenCalledExactlyOnceWith({
    status: 200,
    outcome: "response",
    durationMs: expect.any(Number),
  });
  expect(response.bodyUsed).toBe(false);
});

it("preserves an aborted call even when diagnostics fail", async () => {
  const error = new DOMException("private", "AbortError");
  const observe = vi.fn(() => {
    throw new Error("observer failed");
  });
  const transport = vi.fn(async () => {
    throw error;
  });
  const send = composeHttp(transport, { observe });
  await expect(send("/")).rejects.toBe(error);
  expect(transport).toHaveBeenCalledTimes(1);
  expect(observe).toHaveBeenCalledWith({
    status: null,
    outcome: "aborted",
    durationMs: expect.any(Number),
  });
});

it("retries an explicitly allowed anonymous read only once and observes both attempts", async () => {
  vi.useFakeTimers();
  const transport = vi.fn(async () => new Response(null, { status: 503 }));
  const observe = vi.fn();
  const send = composeHttp(transport, {
    observe,
    middleware: [retryTransientRead((url) => url === "/asset")],
  });
  const response = send("/asset", { credentials: "omit" });
  await vi.advanceTimersByTimeAsync(250);
  expect((await response).status).toBe(503);
  expect(transport).toHaveBeenCalledTimes(2);
  expect(observe).toHaveBeenCalledTimes(2);
});

it("never automatically replays a write, a Request, credentials, headers or Retry-After", async () => {
  const failure = new Response(null, { status: 503 });
  const transport = vi.fn(async () => failure);
  const send = composeHttp(transport, {
    middleware: [retryTransientRead((url) => url === "/asset")],
  });
  await send("/asset", { credentials: "omit", method: "POST" });
  await send("/asset", {
    credentials: "omit",
    headers: { accept: "text/plain" },
  });
  await send("/asset", { credentials: "include" });
  await send(new Request("https://example.test"), { credentials: "omit" });
  await send("/other", { credentials: "omit" });
  failure.headers.set("retry-after", "60");
  await send("/asset", { credentials: "omit" });
  expect(transport).toHaveBeenCalledTimes(6);
});

it("cancels a scheduled retry when the owner goes away", async () => {
  vi.useFakeTimers();
  const transport = vi.fn(async () => new Response(null, { status: 502 }));
  const controller = new AbortController();
  const send = composeHttp(transport, {
    middleware: [retryTransientRead(() => true)],
  });
  const response = send("/asset", {
    credentials: "omit",
    signal: controller.signal,
  });
  await vi.advanceTimersByTimeAsync(100);
  controller.abort();
  await expect(response).rejects.toBe(controller.signal.reason);
  expect(vi.getTimerCount()).toBe(0);
  expect(transport).toHaveBeenCalledTimes(1);
});

it("can attach and detach monitoring after a library captures fetch", async () => {
  const platform = { fetch: vi.fn(async () => new Response()) };
  installNetwork(platform, { middleware: [observeNetwork] });
  const sdk: typeof fetch = platform.fetch.bind(platform);
  const listener = vi.fn();
  const stop = subscribeNetwork(listener);
  try {
    await sdk("/asset");
    expect(listener).toHaveBeenCalledTimes(1);
  } finally {
    stop();
  }
  await sdk("/asset");
  expect(listener).toHaveBeenCalledTimes(1);
});

it("allows a trusted host to supply socket constructors once", () => {
  class Socket extends WebSocket {}
  const platform = { fetch: globalThis.fetch, WebSocket };
  installNetwork(platform, { constructors: { WebSocket: Socket } });
  expect(platform.WebSocket).toBe(Socket);
});

it("routes browser constructors and synchronous methods through the installed adapters", () => {
  const bypass = vi.fn(() => {
    throw new Error("raw browser API");
  });
  const beacon = vi.fn(() => false);
  const open = vi.fn(() => null);
  class Socket extends WebSocket {}
  const platform = {
    fetch: globalThis.fetch,
    navigator: {
      sendBeacon: (..._args: Parameters<Navigator["sendBeacon"]>) => bypass(),
    },
    open: (..._args: Parameters<Window["open"]>) => bypass(),
    WebSocket,
  };
  const observed = vi.fn();
  const stop = subscribeNativeNetwork(observed);
  try {
    installNetwork(platform, {
      constructors: { WebSocket: Socket },
      sendBeacon: beacon,
      open,
      observeNative,
    });
    expect(platform.navigator.sendBeacon("/events", "private")).toBe(false);
    expect(platform.open("/login", "_blank")).toBeNull();
    expect(beacon).toHaveBeenCalledWith("/events", "private");
    expect(open).toHaveBeenCalledWith("/login", "_blank");
    expect(platform.WebSocket.OPEN).toBe(WebSocket.OPEN);
    // A malformed URL exercises native validation without opening a socket.
    expect(() => new platform.WebSocket("invalid:")).toThrow();
    expect(observed.mock.calls).toEqual([
      ["sendBeacon"],
      ["open"],
      ["WebSocket"],
    ]);
    expect(bypass).not.toHaveBeenCalled();
  } finally {
    stop();
  }
});

it("interposes before SDK capture and preserves native receiver and subclass semantics", () => {
  const nav = {
    sendBeacon(_url: string | URL) {
      return this === nav;
    },
  };
  const platform = { fetch: globalThis.fetch, navigator: nav, WebSocket };
  const observeNative = vi.fn(() => {
    throw new Error("diagnostics");
  });
  installNetwork(platform, { observeNative });
  const captured = nav.sendBeacon.bind(nav);
  expect(captured("/events")).toBe(true);
  expect(platform.WebSocket).not.toBe(WebSocket);
  expect(platform.WebSocket.prototype).toBe(WebSocket.prototype);
  expect(observeNative).toHaveBeenCalledExactlyOnceWith("sendBeacon");
});
