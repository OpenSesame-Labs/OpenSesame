import {
  type BoundaryValue,
  type JsonValue,
  overlapCast,
} from "@opensesame/os-domain";
import { afterEach, beforeEach, vi } from "vitest";
import { configureHost } from "../host.js";
import { createTestHost } from "../test-host.js";
import { webLocksDouble } from "./__tests__/web-locks-double.js";
import * as kv from "./kv.js";
import type { NativeProviderTransport } from "./native-connector-transport.js";

const SECRET_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** Runtime-only credential text. Callers must not write the result to disk. */
export function syntheticNativeSecret(length: number): string {
  if (!Number.isSafeInteger(length) || length < 1 || length > 256)
    throw new Error("Synthetic secret length is out of range");
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const byte of bytes) {
    out += SECRET_ALPHABET.charAt(byte % SECRET_ALPHABET.length);
  }
  return out;
}

export function installNativeApiTests(): void {
  beforeEach(() => {
    kv.kvForgetAll();
    const memory = new Map<string, string>();
    vi.spyOn(kv.kvSeams, "kvGet").mockImplementation(
      (key) => memory.get(key) ?? null,
    );
    vi.spyOn(kv.kvSeams, "kvSetDurable").mockImplementation(
      async (key, value) => {
        memory.set(key, value);
      },
    );
    vi.spyOn(kv, "kvDurability").mockReturnValue("persistent");
    vi.spyOn(kv, "kvRefresh").mockResolvedValue(undefined);
    configureHost(createTestHost({ locks: overlapCast(webLocksDouble()) }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    configureHost(createTestHost());
  });
}
type Route = { match: RegExp; method?: string; status?: number };
export type GeneratedRoute = Route & { makeBody: () => object };
type NativeRoute = GeneratedRoute | (Route & { body?: JsonValue });

/** Match the first declared route and record even rejected requests. */
export function nativeRoutes(...replies: NativeRoute[]) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    const reply = replies.find(
      (entry) =>
        entry.match.test(url) &&
        (!entry.method || entry.method === (init?.method ?? "GET")),
    );
    if (!reply) throw new Error(`Unexpected request to ${url}`);
    const body = "makeBody" in reply ? reply.makeBody() : reply.body;
    return new Response(body === undefined ? "" : JSON.stringify(body), {
      status: reply.status ?? 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  return { fetch, calls, transport: { fetch, assertCurrent: vi.fn() } };
}

export function nativeAnswers(
  ...replies: { body: BoundaryValue; status?: number }[]
) {
  const fetch = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => {
    const response = replies.shift();
    if (!response) throw new Error("No provider response remaining");
    return new Response(JSON.stringify(response.body), {
      status: response.status ?? 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  const assertCurrent = vi.fn();
  const transport: NativeProviderTransport = { fetch, assertCurrent };
  return { transport, fetch, assertCurrent };
}
export const nativeApiDraft = (providerId = "notion") => ({
  providerId,
  displayName: "Team API",
  parameters: {},
  credentials: { api_key: "private-native-key" },
});
