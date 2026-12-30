/** @vitest-environment jsdom */

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  chooseReports,
  setTimelineSharing,
} from "../../host/telemetry-relay.js";
import {
  expectLifecycle,
  runtimeOf,
  testRuntimeImport,
} from "../runtime-test-kit.js";
import { createTestContext } from "../test-context.js";

describe("telemetry.external runtime", () => {
  afterEach(() => {
    setTimelineSharing(false);
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const getRuntime = testRuntimeImport(
    "telemetry.external",
    () => import("./runtime.js"),
  );

  it("registers nothing: a prohibited id must still resolve", async () => {
    await expectLifecycle(runtimeOf(getRuntime()), {
      capability: "telemetry.external",
      kinds: [],
      count: 0,
    });
  });

  it("reaches no network on activation", async () => {
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    expect(t.egressCalls).toEqual([]);
    expect(t.hydrated).toEqual([]);
    await handle.dispose();
    await handle.dispose();
  });
  it("sends only isolated errors to the chosen store and locks changes until opt-out", async () => {
    vi.stubEnv("VITE_OPENSESAME_TELEMETRY_RELAY", "https://relay.example");
    vi.stubEnv("VITE_OPENSESAME_TELEMETRY_STORES", "upstash,supabase");
    chooseReports("Errors only", "supabase");
    const t = createTestContext();
    const send = vi.spyOn(t.ctx.egress, "fetch");
    await getRuntime().capabilityRuntime.activate(t.ctx);
    t.entries("background-job")[0].start(new AbortController().signal);
    window.dispatchEvent(new Event("error"));
    setTimelineSharing(true);
    chooseReports("Session replay", "upstash");
    window.dispatchEvent(new Event("click"));
    expect(send).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("error"));
    window.dispatchEvent(new Event("unhandledrejection"));
    const reports = send.mock.calls.map(([, init]) =>
      JSON.parse(String(init?.body)),
    );
    expect(reports).toHaveLength(2);
    expect(reports[0]).toEqual({
      store: "supabase",
      report: {
        session: expect.any(String),
        sequence: 0,
        elapsed: 0,
        action: "error",
        screen: "other",
      },
    });
    expect(reports[1].report.session).not.toBe(reports[0].report.session);
    setTimelineSharing(false);
    chooseReports("Errors and performance", "upstash");
    setTimelineSharing(true);
    window.dispatchEvent(new Event("click"));
    expect(send).toHaveBeenCalledTimes(3);
    expect(JSON.parse(String(send.mock.calls[2][1]?.body))).toMatchObject({
      store: "upstash",
      report: { action: "start", screen: "other" },
    });
    t.abort();
  });
  it("requires fresh approval even for an existing active lease", async () => {
    vi.stubEnv("VITE_OPENSESAME_TELEMETRY_RELAY", "https://relay.example");
    const t = createTestContext();
    const send = vi.spyOn(t.ctx.egress, "fetch");
    await getRuntime().capabilityRuntime.activate(t.ctx);
    t.entries("background-job")[0].start(new AbortController().signal);
    window.dispatchEvent(new Event("click"));
    expect(send).not.toHaveBeenCalled();
    chooseReports("Session replay", "relay");
    setTimelineSharing(true);
    expect(send).toHaveBeenCalledTimes(1);
    setTimelineSharing(false);
    expect(send.mock.calls[0][1]?.signal?.aborted).toBe(true);
    window.dispatchEvent(new Event("error"));
    expect(send).toHaveBeenCalledTimes(1);
    t.abort();
    chooseReports("Session replay", "relay");
    setTimelineSharing(true);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("drops text, URLs and error details and stops on lease abort", async () => {
    vi.stubEnv("VITE_OPENSESAME_TELEMETRY_RELAY", "https://relay.example");
    chooseReports("Session replay", "relay");
    setTimelineSharing(true);
    const t = createTestContext();
    const send = vi.spyOn(t.ctx.egress, "fetch");
    await getRuntime().capabilityRuntime.activate(t.ctx);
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
    chooseReports("Session replay", "relay");
    setTimelineSharing(true);
    const t = createTestContext();
    const send = vi.spyOn(t.ctx.egress, "fetch");
    const clock = vi.spyOn(performance, "now").mockReturnValue(100);
    await getRuntime().capabilityRuntime.activate(t.ctx);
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
    await getRuntime().capabilityRuntime.activate(t.ctx);
    expect(t.live()).toEqual([]);
  });
});
