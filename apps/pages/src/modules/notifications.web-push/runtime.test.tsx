/** @vitest-environment jsdom */
import { composeHost, configureHost, host } from "@opensesame/app-core/host.js";
import { planWith } from "@opensesame/app-core/lib/capabilities/__tests__/plan-with.js";
import { CAPABILITY_CATALOG } from "@opensesame/app-core/lib/capabilities/catalog.js";
import { createEgressPort } from "@opensesame/app-core/lib/capabilities/egress.js";
import { overlapCast } from "@opensesame/os-domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pushSeams } from "../../lib/push-enrolment.js";
import {
  NO_SIDE_EFFECTS,
  expectLifecycle,
  importUnderSpies,
} from "../runtime-test-kit.js";
import { createTestContext } from "../test-context.js";

const capability = "notifications.web-push";
const original = { ...pushSeams };
const originalHost = host();

// Both suites need this first evaluation observed, even when shuffled.
const {
  module: { capabilityRuntime: runtime },
  effects,
} = await importUnderSpies(() => import("./runtime.js"));
const { workerControllerSeams } = await import(
  "@opensesame/app-core/lib/capabilities/worker/seams.js"
);
const { BASE, CORE_URL, PUSH_URL, DISTRIBUTION, CORE_ONLY_DISTRIBUTION } =
  await import("@opensesame/app-core/lib/capabilities/worker/test-harness.js");

afterEach(() => {
  vi.restoreAllMocks();
  Object.assign(pushSeams, original);
  configureHost(originalHost);
});

describe("notifications.web-push runtime", () => {
  it("imports with no fetch, timer, DOM or storage side effect", () => {
    expect(effects).toEqual(NO_SIDE_EFFECTS);
    expect(runtime.capability).toBe(capability);
  });

  it("registers one settings panel, the enrolment row; the permission is the person's to grant", async () => {
    await expectLifecycle(runtime, {
      capability,
      kinds: ["settings-panel"],
      count: 1,
    });
  });

  it("reaches no network on activation, reads only its own key, and routes enrolment through the egress port until it is disposed", async () => {
    const raw = vi.spyOn(globalThis, "fetch");
    const before = pushSeams.fetchFn;
    const t = createTestContext();
    const handle = await runtime.activate(t.ctx);
    expect(t.egressCalls).toEqual([]);
    expect(t.hydrated).toEqual([
      ["push.subscription.id", "push.forget.pending"],
    ]);
    expect(pushSeams.fetchFn).not.toBe(before);
    const [panel] = t.entries("settings-panel");
    expect(panel?.category).toBe("general");
    await handle.dispose();
    await handle.dispose();
    // Disposal must deny pending requests without falling back to raw fetch.
    await expect(
      pushSeams.fetchFn("https://identity.example.test/v1/x", {}),
    ).rejects.toMatchObject({
      name: "EgressDenied",
      code: "capability-not-approved",
    });
    expect(raw).not.toHaveBeenCalled();
    expect(t.egressCalls).toEqual([]);
  });

  it("is admitted by the real egress port under the purpose its descriptor declares", async () => {
    const descriptor = CAPABILITY_CATALOG.capabilities.find(
      (d) => d.id === capability,
    );
    if (!descriptor) throw new Error("catalog lacks notifications.web-push");
    const sent: string[] = [];
    const egress = createEgressPort({
      capability: descriptor,
      plan: () => planWith([capability]),
      allowedOrigins: ["https://app.example.test"],
      fetchImpl: async (input) => {
        sent.push(String(input));
        return new Response("{}", { status: 200 });
      },
    });
    const raw = vi.spyOn(globalThis, "fetch");
    const handle = await runtime.activate({
      ...createTestContext().ctx,
      egress,
    });
    const url =
      "https://identity.example.test/v1/notification-channels/push/key";
    const response = await pushSeams.fetchFn(url, { method: "GET" });
    expect(response.status).toBe(200);
    expect(sent).toEqual([url]);
    await handle.dispose();
    await expect(
      pushSeams.fetchFn(url, { method: "GET" }),
    ).rejects.toMatchObject({ code: "capability-not-approved" });
    expect(sent).toEqual([url]);
    expect(raw).not.toHaveBeenCalled();
  });
});

describe("notifications.web-push knows which worker can ring the doorbell", () => {
  function activate(distribution: () => Promise<typeof DISTRIBUTION>) {
    const capabilities = { moduleTable: async () => ({}), distribution };
    configureHost(
      composeHost(originalHost, { env: originalHost.env, capabilities }),
    );
    return runtime.activate(createTestContext().ctx);
  }

  it("counts only the push variant's script while it is active, and puts the default back on dispose", async () => {
    vi.spyOn(workerControllerSeams, "baseUrl").mockReturnValue(BASE);
    const handle = await activate(async () => DISTRIBUTION);
    // SAFETY: workerIsPush only reads active.scriptURL.
    const matches = (scriptURL: string) =>
      pushSeams.workerIsPush(overlapCast({ active: { scriptURL } }));
    expect(matches(PUSH_URL)).toBe(true);
    expect(matches(CORE_URL)).toBe(false);
    expect(matches(`${PUSH_URL}?r=2`)).toBe(true);
    await handle.dispose();
    expect(pushSeams.workerIsPush).toBe(original.workerIsPush);
  });

  it.each([
    ["the build names no push variant", CORE_ONLY_DISTRIBUTION],
    ["the host has no distribution to read", null],
  ] as const)("leaves every worker counting when %s", async (_, build) => {
    const handle = await activate(async () => {
      if (!build) throw new Error("no distribution");
      return build;
    });
    expect(pushSeams.workerIsPush).toBe(original.workerIsPush);
    await handle.dispose();
  });
});
