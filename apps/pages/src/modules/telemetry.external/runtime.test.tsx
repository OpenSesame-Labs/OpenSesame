/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import { setTimelineSharing } from "../../host/capability-artifacts.js";
import {
  NO_SIDE_EFFECTS,
  expectLifecycle,
  importUnderSpies,
  runtimeOf,
} from "../runtime-test-kit.js";
import { createTestContext } from "../test-context.js";
import type * as Runtime from "./runtime.js";

let runtime: typeof Runtime;

describe("telemetry.external runtime", () => {
  afterEach(() => {
    setTimelineSharing(false);
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("imports with no fetch, timer, DOM or storage side effect", async () => {
    const loaded = await importUnderSpies(() => import("./runtime.js"));
    runtime = loaded.module;
    expect(loaded.effects).toEqual(NO_SIDE_EFFECTS);
    expect(runtime.capabilityRuntime.capability).toBe("telemetry.external");
  });

  it("registers nothing: a prohibited id must still resolve", async () => {
    await expectLifecycle(runtimeOf(runtime), {
      capability: "telemetry.external",
      kinds: [],
      count: 0,
    });
  });

  it("reaches no network on activation", async () => {
    const t = createTestContext();
    const handle = await runtime.capabilityRuntime.activate(t.ctx);
    expect(t.egressCalls).toEqual([]);
    expect(t.hydrated).toEqual([]);
    await handle.dispose();
    await handle.dispose();
  });
  it("requires fresh approval even for an existing active lease", async () => {
    vi.stubEnv("VITE_OPENSESAME_TELEMETRY_RELAY", "https://relay.example");
    const t = createTestContext();
    const send = vi.spyOn(t.ctx.egress, "fetch");
    await runtime.capabilityRuntime.activate(t.ctx);
    t.entries("background-job")[0].start(new AbortController().signal);
    window.dispatchEvent(new Event("click"));
    expect(send).not.toHaveBeenCalled();
    setTimelineSharing(true);
    expect(send).toHaveBeenCalledTimes(1);
    setTimelineSharing(false);
    expect(send.mock.calls[0][1]?.signal?.aborted).toBe(true);
    window.dispatchEvent(new Event("error"));
    expect(send).toHaveBeenCalledTimes(1);
    t.abort();
    setTimelineSharing(true);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("drops text, URLs and error details and stops on lease abort", async () => {
    vi.stubEnv("VITE_OPENSESAME_TELEMETRY_RELAY", "https://relay.example");
    setTimelineSharing(true);
    const t = createTestContext();
    const send = vi.spyOn(t.ctx.egress, "fetch");
    await runtime.capabilityRuntime.activate(t.ctx);
    expect(send).not.toHaveBeenCalled();
    t.entries("background-job")[0].start(new AbortController().signal);
    history.replaceState(
      null,
      "",
      `${import.meta.env.BASE_URL}vault/private-id?secret#token`,
    );
    window.dispatchEvent(
      new ErrorEvent("error", { message: "private-detail" }),
    );
    expect(send).toHaveBeenCalledTimes(3);
    expect(JSON.parse(String(send.mock.calls[1][1]?.body)).action).toBe(
      "navigate",
    );
    const [url, init] = send.mock.calls[2];
    expect(url).toBe("https://relay.example/events");
    expect(init).toMatchObject({
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      session: expect.any(String),
      sequence: 2,
      elapsed: expect.any(Number),
      action: "error",
      screen: "item",
    });
    window.dispatchEvent(new Event("error"));
    expect(send).toHaveBeenCalledTimes(3);
    vi.spyOn(navigator, "onLine", "get").mockReturnValueOnce(false);
    window.dispatchEvent(new Event("unhandledrejection"));
    t.abort();
    expect(init?.signal?.aborted).toBe(true);
    window.dispatchEvent(new Event("click"));
    expect(send).toHaveBeenCalledTimes(3);
  });
  it("rotates the session after 30 minutes without recycling the previous identifier", async () => {
    vi.stubEnv("VITE_OPENSESAME_TELEMETRY_RELAY", "https://relay.example");
    setTimelineSharing(true);
    const t = createTestContext();
    const send = vi.spyOn(t.ctx.egress, "fetch");
    const clock = vi.spyOn(performance, "now").mockReturnValue(100);
    await runtime.capabilityRuntime.activate(t.ctx);
    t.entries("background-job")[0].start(new AbortController().signal);
    clock.mockReturnValue(1800100);
    window.dispatchEvent(new Event("error"));
    t.abort();
    const [first, next] = send.mock.calls.map(([, init]) =>
      JSON.parse(String(init?.body)),
    );
    expect(next.session).not.toBe(first.session);
    expect(next).toMatchObject({ sequence: 0, elapsed: 0, action: "error" });
  });
  it.each([
    "http://insecure.example",
    "https://user@relay.example",
    "https://relay.example/path",
  ])("ignores %s", async (value) => {
    vi.stubEnv("VITE_OPENSESAME_TELEMETRY_RELAY", value);
    const t = createTestContext();
    await runtime.capabilityRuntime.activate(t.ctx);
    expect(t.live()).toEqual([]);
  });
});
