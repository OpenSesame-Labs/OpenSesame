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
