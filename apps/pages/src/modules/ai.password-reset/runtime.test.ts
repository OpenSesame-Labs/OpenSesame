import * as model from "@opensesame/app-core/lib/browser-inference.js";
import * as pairing from "@opensesame/app-core/lib/browser-pairing.js";
import * as readiness from "@opensesame/app-core/lib/password-reset/readiness.js";
import { VAULT_RESET_RUNS_KEY } from "@opensesame/app-core/lib/password-reset/vault-run-tracker.js";
import { passwordResetVaultUiSeams } from "@opensesame/app-core/lib/password-reset/vault-ui-seam.js";
import { describe, expect, it, vi } from "vitest";
import { createTestContext } from "../test-context.js";
import { capabilityRuntime } from "./runtime.js";

describe("password reset runtime", () => {
  it("checks approval before looking for a model or a remote browser", async () => {
    const handle = await capabilityRuntime.activate(createTestContext().ctx);
    const grant = {
      hostApi: "https://host.example.test",
      clientId: "test",
      expiresAt: Date.now() + 60_000,
      capabilities: ["host.sync.read"],
    };
    try {
      const current = vi
        .spyOn(pairing, "currentBrowserGrant")
        .mockReturnValue(grant);
      const probe = vi.spyOn(model, "browserInference");
      const check = vi
        .spyOn(readiness, "evaluatePasswordResetReadiness")
        .mockResolvedValue({ ok: false, reason: "runtime" });
      const { evaluateReadiness } = passwordResetVaultUiSeams;
      expect(await evaluateReadiness([])).toEqual({
        ok: false,
        reason: "feature-off",
      });
      expect(current).not.toHaveBeenCalled();
      const approved = ["ai.password-reset"];
      expect(await evaluateReadiness(approved)).toEqual({
        ok: false,
        reason: "approval",
      });
      expect(probe).not.toHaveBeenCalled();
      expect(check).not.toHaveBeenCalled();
      current.mockReturnValue({
        ...grant,
        capabilities: ["host.rotations.write"],
      });
      expect(await evaluateReadiness(approved)).toEqual({
        ok: false,
        reason: "runtime",
      });
      expect(check).toHaveBeenCalledOnce();
      check.mockResolvedValue({ ok: true });
      expect(await evaluateReadiness(approved)).toEqual({ ok: true });
    } finally {
      vi.restoreAllMocks();
      handle.dispose();
    }
  });

  it("hydrates tracked jobs before registering the notice bridge", async () => {
    const context = createTestContext();
    let releaseHydration: () => void = () => {
      throw new Error("hydration was not started");
    };
    const barrier = new Promise<void>((resolve) => {
      releaseHydration = resolve;
    });
    const activation = capabilityRuntime.activate({
      ...context.ctx,
      hydrate: async (keys) => {
        await barrier;
        await context.ctx.hydrate(keys);
      },
    });
    expect(context.registered).toEqual([]);
    releaseHydration();
    const handle = await activation;
    try {
      expect(context.hydrated).toEqual([[VAULT_RESET_RUNS_KEY]]);
      expect(context.entries("unlock-effect")).toContainEqual(
        expect.objectContaining({ id: "adopt-reset-addresses" }),
      );
      expect(context.entries("background-job")).not.toContainEqual(
        expect.objectContaining({ id: "password-reset-mail" }),
      );
      expect(context.entries("background-job")).toContainEqual(
        expect.objectContaining({ id: "password-reset-run-notices" }),
      );
    } finally {
      handle.dispose();
    }
  });

  it("registers the takeover route through the approved capability", async () => {
    const context = createTestContext();
    const handle = await capabilityRuntime.activate(context.ctx);
    try {
      expect(context.entries("route")).toContainEqual(
        expect.objectContaining({
          id: "password-reset-takeover",
          path: "/runs/:runId",
          framed: true,
        }),
      );
    } finally {
      handle.dispose();
    }
  });
});
