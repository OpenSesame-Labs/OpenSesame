/** @vitest-environment jsdom */
import { claimPath } from "@opensesame/app-core/lib/claims/arrival.js";
import { devicePath } from "@opensesame/app-core/lib/device-link.js";
import { ceremonyRouterPath } from "@opensesame/app-core/lib/interactions-route.js";
import { describe, expect, it } from "vitest";
import {
  expectLifecycle,
  runtimeOf,
  testRuntimeImport,
} from "../runtime-test-kit.js";
import { createTestContext } from "../test-context.js";

describe("identity.ceremonies runtime", () => {
  const getRuntime = testRuntimeImport(
    "identity.ceremonies",
    () => import("./runtime.js"),
  );

  it("registers the five ceremony routes and two aliases, nothing else (LOAD-09)", async () => {
    await expectLifecycle(runtimeOf(getRuntime()), {
      capability: "identity.ceremonies",
      kinds: ["route"],
      count: 7,
    });
  });

  it("serves every ceremony before unlock, at the spec's paths", async () => {
    const t = createTestContext();
    const handle = await getRuntime().capabilityRuntime.activate(t.ctx);
    expect(
      t.entries("route").map((r) => [r.id, r.path, r.framed, r.gate]),
    ).toEqual([
      ["device", "/device", true, "any"],
      ["claim", "/claim", true, "any"],
      ["interaction", "/i/:ref", true, "any"],
      ["approve", "/approve/:ref", true, "any"],
      ["invoke", "/invoke/:kind", true, "any"],
      ["guest", "/guest", false, "any"],
      ["delegate", "/delegate", false, "any"],
    ]);
    // `spec/config/ceremony-routes.json` names each path once (ADR 0139); the
    // literals above are what the registry parity sweep reads.
    expect(t.entries("route").map((r) => r.path)).toEqual([
      devicePath("/"),
      claimPath("/"),
      ceremonyRouterPath("interaction"),
      ceremonyRouterPath("approve"),
      ceremonyRouterPath("invoke"),
      ceremonyRouterPath("guest"),
      ceremonyRouterPath("delegate"),
    ]);
    await handle.dispose();
  });
});
