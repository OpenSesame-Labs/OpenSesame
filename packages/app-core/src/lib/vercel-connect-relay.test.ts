import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyConnectCallbackBase,
  connectCallbackBase,
} from "./connect-callback.js";
import { relayFetch } from "./vercel-connect-relay.js";

afterEach(() => {
  applyConnectCallbackBase(undefined);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function stallRelay(message: string) {
  applyConnectCallbackBase("https://relay.example");
  vi.stubGlobal(
    "fetch",
    vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener(
            "abort",
            () => reject(new DOMException(message, "AbortError")),
            { once: true },
          );
        }),
    ),
  );
}

describe("Connect relay transport", () => {
  it("aborts a stalled relay fetch and reports a timeout", async () => {
    vi.useFakeTimers();
    stallRelay("The operation was aborted.");
    const pending = relayFetch("/v1/connect/connections");
    const rejected = expect(pending).rejects.toMatchObject({
      status: 0,
      code: "timeout",
    });
    await vi.advanceTimersByTimeAsync(8_000);
    await rejected;
  });

  it("keeps a caller's abort distinct from the relay's own timeout", async () => {
    stallRelay("aborted");
    const outer = new AbortController();
    const pending = relayFetch("/v1/connect/connections", {
      signal: outer.signal,
    });
    const rejected = expect(pending).rejects.toMatchObject({
      code: "unreachable",
    });
    outer.abort();
    await rejected;
  });
});

it("is empty with nothing configured", () => {
  expect(connectCallbackBase()).toBe("");
});

it("takes the deployed base and forgets it", () => {
  applyConnectCallbackBase("https://relay.example ");
  expect(connectCallbackBase()).toBe("https://relay.example");
  applyConnectCallbackBase(undefined);
  expect(connectCallbackBase()).toBe("");
});

it("resolves `/` to the page's own origin, where the app serves the relay", () => {
  applyConnectCallbackBase("/");
  expect(connectCallbackBase("https://opensesame.example")).toBe(
    "https://opensesame.example",
  );
  expect(connectCallbackBase("")).toBe("");
});
