import { compositionStore } from "@opensesame/app-core/lib/capabilities/store.js";
import * as identity from "@opensesame/app-core/lib/identity.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  provideGuideDeviceForm,
  provideGuideInstallOffer,
  provideGuideSupportModelPicks,
  resetGuideVaultAnnouncerForTest,
} from "@opensesame/app-core/tutorial/registry/predicates.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as tiles from "../sections/settings/provider-tile-items.js";
import { buildTutorialGateOptions } from "./tutorial-gate-options.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  provideGuideInstallOffer(() => false);
  provideGuideDeviceForm(() => ({ narrow: false, keys: true }));
  provideGuideSupportModelPicks(() => false);
  resetGuideVaultAnnouncerForTest();
});

describe("buildTutorialGateOptions", () => {
  it("groups providers only for integration questions and only once per gate", () => {
    const group = vi.spyOn(tiles, "integrationCandidates");
    const draws = vi.spyOn(tiles, "integrationDraws").mockReturnValue(false);
    const gate = buildTutorialGateOptions(false);
    gate.sectionDrawn?.("feature.telemetry");
    expect(gate.sectionDrawn?.("integration.ai")).toBe(true);
    expect(gate.sectionDrawn?.("integration.unknown")).toBe(false);
    expect(group).not.toHaveBeenCalled();

    expect(gate.sectionDrawn?.("integration.identity")).toBe(false);
    expect(gate.sectionDrawn?.("integration.identity")).toBe(false);
    expect(gate.sectionDrawn?.("integration.services")).toBe(false);
    expect(group).toHaveBeenCalledOnce();
    expect(draws).toHaveBeenCalledTimes(2);

    draws.mockReturnValue(true);
    const next = buildTutorialGateOptions(false);
    expect(next.sectionDrawn?.("integration.identity")).toBe(true);
    expect(group).toHaveBeenCalledTimes(2);
    expect(gate.sectionDrawn?.("integration.identity")).toBe(false);
  });

  it("defaults identityApi from isRemoteIdentityConfigured", () => {
    const identitySpy = vi
      .spyOn(identity, "isRemoteIdentityConfigured")
      .mockReturnValue(false);
    // SAFETY: test fixture — `buildTutorialGateOptions` only reads `plan.capabilities`.
    vi.spyOn(compositionStore, "getSnapshot").mockReturnValue({
      plan: { capabilities: {} },
    } as ReturnType<typeof compositionStore.getSnapshot>);
    // SAFETY: test fixture — gate reads vault status for connector tile roads only.
    vi.spyOn(vaultStore, "getSnapshot").mockReturnValue({
      status: "locked",
      guest: false,
      tomb: "personal",
    } as ReturnType<typeof vaultStore.getSnapshot>);
    vi.stubEnv("VITE_OPENSESAME_TELEMETRY_RELAY", "https://relay.example");
    expect(buildTutorialGateOptions().sectionDrawn?.("feature.telemetry")).toBe(
      true,
    );
    expect(identitySpy).toHaveBeenCalled();
  });
});
