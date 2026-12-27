import { describe, expect, it } from "vitest";
import { parseCanaryActivation, recordCanaryHit } from "./canary/detect.js";
import { refuseUnsupportedDuressFormat } from "./feature/format.js";
import {
  compareFeatureModes,
  enrollmentAssetReadiness,
  registerDuressFeature,
  resolveDuressMode,
} from "./feature/mode.js";

describe("feature registration", () => {
  it("off mode fetches no UI/adapters; enrollment readiness fails closed", () => {
    const off = registerDuressFeature(resolveDuressMode({}));
    expect(off.uiSurfaces).toEqual([]);
    expect(off.networkAllowed).toBe(false);
    expect(compareFeatureModes().off.fetchesDuressUi).toBe(false);
    expect(
      enrollmentAssetReadiness({
        modulesCached: false,
        durableStorage: true,
        offlineBootOk: true,
        swMismatch: false,
      }).ok,
    ).toBe(false);
    expect(registerDuressFeature("local_only").adapters.includes("peer")).toBe(
      false,
    );
    expect(
      refuseUnsupportedDuressFormat({ duressFormatVersion: 9, armed: true }, 1),
    ).toEqual({ ok: false, code: "unsupported_profile_version" });
  });
});

describe("canary + feature", () => {
  it("rejects destructive injection and refuses unsupported formats", () => {
    expect(() =>
      parseCanaryActivation({
        version: 1,
        canaryId: "c",
        routeRef: "r",
        wipe: true,
      }),
    ).toThrow(/destructive/);
    const hit = recordCanaryHit({
      canaryId: "c1",
      detectedAt: new Date().toISOString(),
    });
    expect(hit.kind).toBe("detection_only");
    expect(resolveDuressMode({})).toBe("off");
    expect(
      refuseUnsupportedDuressFormat({ duressFormatVersion: 9, armed: true }, 1),
    ).toEqual({ ok: false, code: "unsupported_profile_version" });
  });
});
