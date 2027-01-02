import { beforeEach, describe, expect, it, vi } from "vitest";
import { FEATURES } from "./capabilities/features.js";
import { INTEGRATIONS } from "./capabilities/integrations.js";
import * as guidance from "./guidance.js";
import {
  CORE_RECOMMENDATIONS,
  RECOMMENDATIONS,
  RECOMMENDATIONS_FOR,
  RECOMMENDATION_TRIGGERS,
  type RecommendationFacts,
  type RecommendationTrigger,
  pickRecommendation,
  recommendationById,
  signalRecommendation,
  subscribeRecommendationSignals,
} from "./recommendations.js";

/** A fresh Default install: everything available, nothing set up. */
function facts(over: Partial<RecommendationFacts> = {}): RecommendationFacts {
  return {
    featureOn: () => false,
    featureAvailable: () => true,
    integrationDrawn: () => true,
    backupSaved: false,
    recoveryKeySaved: true,
    passwordResetBlocker: null,
    ...over,
  };
}

function pick(trigger: RecommendationTrigger, given = facts()) {
  const made = new Set(guidance.loadGuidance().recommendations);
  return pickRecommendation(trigger, given, made, RECOMMENDATIONS);
}

beforeEach(() => {
  const original = { ...guidance.guidanceSeams };
  let stored: string | null = null;
  guidance.guidanceSeams.read = () => stored;
  guidance.guidanceSeams.write = (value) => {
    stored = value;
  };
  return () => {
    Object.assign(guidance.guidanceSeams, original);
  };
});

describe("the recommendation registry", () => {
  it("wants only the core ones where no optional feature ships", () => {
    const none = facts({
      featureAvailable: () => false,
      recoveryKeySaved: false,
    });
    const wanted = RECOMMENDATIONS.filter((entry) => entry.wanted(none));
    expect(wanted).toEqual(CORE_RECOMMENDATIONS);
  });

  it("names only recommendations that exist, each under some act", () => {
    const named = new Set(Object.values(RECOMMENDATIONS_FOR).flat());
    for (const id of named) {
      expect(recommendationById(id), id).not.toBeNull();
    }
    for (const entry of RECOMMENDATIONS) {
      expect(entry.compactTitle.trim().length, entry.id).toBeGreaterThan(0);
      expect(entry.compactTitle.length, entry.id).toBeLessThanOrEqual(26);
      expect(named.has(entry.id), `${entry.id} has no act`).toBe(true);
    }
  });

  it("points only at features and sections that exist", () => {
    const features = new Set<string>(FEATURES.map((feature) => feature.id));
    const anchors = new Set([
      // Settings › Security's own panel (`VaultKeyProtectionPanel`).
      "/settings/security#vault-key-protection",
      ...FEATURES.map((feature) => `/settings/features/${feature.id}`),
      ...FEATURES.map((feature) => `/settings/features#feature-${feature.id}`),
      ...INTEGRATIONS.map(
        (entry) => `/settings/integrations#integration-${entry.id}`,
      ),
    ]);
    for (const { id, action } of RECOMMENDATIONS) {
      if (action.kind === "feature") {
        expect(features.has(action.feature), id).toBe(true);
        if (action.next) expect(anchors.has(action.next), id).toBe(true);
      } else {
        expect(anchors.has(action.to), id).toBe(true);
      }
    }
  });

  it("keeps its words short enough for a card", () => {
    for (const entry of RECOMMENDATIONS) {
      expect(entry.title.length, entry.id).toBeLessThanOrEqual(48);
      expect(entry.body.length, entry.id).toBeLessThanOrEqual(190);
      expect(entry.label.length, entry.id).toBeLessThanOrEqual(28);
    }
  });
});

describe("what an act recommends", () => {
  it("offers password reset after a password is generated", () => {
    expect(pick("password.generated")?.id).toBe("password-reset");
  });

  it.each([
    ["moves on to the runtime once the feature is on but not ready", "runtime"],
    [
      "names the model, not the runtime, when a model is what is missing",
      "model",
    ],
  ] as const)("%s", (_, passwordResetBlocker) => {
    const on = facts({
      featureOn: (id) => id === "password-reset",
      passwordResetBlocker,
    });
    expect(pick("password.generated", on)?.id).toBe(
      `password-reset-${passwordResetBlocker}`,
    );
  });

  it("recommends nothing about password reset once it can run", () => {
    const ready = facts({
      featureOn: (id) => id === "password-reset" || id === "security-checks",
      passwordResetBlocker: null,
    });
    expect(pick("password.generated", ready)).toBeNull();
  });

  it("offers backups on opening the vault, a save, an export and an import", () => {
    for (const act of [
      "vault.opened",
      "item.saved",
      "vault.exported",
      "vault.imported",
    ] as const) {
      expect(pick(act)?.id).toBe("backups");
    }
  });

  it("does not offer backups that are already saved", () => {
    const saved = facts({ backupSaved: true });
    expect(pick("vault.exported", saved)).toBeNull();
    expect(pick("vault.opened", saved)).toBeNull();
    expect(pick("item.saved", saved)?.id).toBe("breach-checks");
  });

  it("offers backups on opening the vault only the first time", () => {
    guidance.rememberRecommendationMade("backups");
    expect(pick("vault.opened")).toBeNull();
  });

  it("asks for a recovery key before anything else, until there is one", () => {
    const bare = facts({ recoveryKeySaved: false });
    expect(pick("vault.opened", bare)?.id).toBe("recovery-key");
    expect(pick("vault.opened")?.id).toBe("backups");
  });

  it("makes each recommendation once", () => {
    guidance.rememberRecommendationMade("backups");
    guidance.rememberRecommendationMade("breach-checks");
    expect(pick("item.saved")?.id).toBe("autofill");
    guidance.rememberRecommendationMade("autofill");
    expect(pick("item.saved")).toBeNull();
  });

  it("never names a feature this build cannot switch on", () => {
    const bare = facts({
      featureAvailable: () => false,
      integrationDrawn: () => false,
    });
    for (const act of RECOMMENDATION_TRIGGERS) {
      expect(pick(act, bare), act).toBeNull();
    }
  });
});

describe("signals", () => {
  it("reach a listener, and stop when it leaves", () => {
    const heard = vi.fn();
    const stop = subscribeRecommendationSignals(heard);
    signalRecommendation("item.saved");
    stop();
    signalRecommendation("item.saved");
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledWith("item.saved");
  });
});

describe("guidance record", () => {
  const { loadGuidance, setGuidanceMode } = guidance;
  const empty = { mode: "auto", chosen: false, tours: [], recommendations: [] };

  it("starts empty, starting tours itself, with nothing chosen", () => {
    expect(loadGuidance()).toEqual(empty);
    expect(guidance.DEFAULT_GUIDANCE_MODE).toBe("auto");
  });

  it("keeps a mode only when somebody chose it", () => {
    // Written beside the first answer, before anyone touched the setting.
    guidance.rememberTourAnswered("vault.lock");
    expect(loadGuidance().chosen).toBe(false);
    expect(
      guidance.parseGuidance(JSON.stringify({ mode: "offer", tours: [] })).mode,
    ).toBe(guidance.DEFAULT_GUIDANCE_MODE);
    for (const mode of ["offer", "off", "auto"] as const) {
      setGuidanceMode(mode);
      expect(loadGuidance()).toMatchObject({ mode, chosen: true });
    }
  });

  it("lets tips speak unless somebody chose off", () => {
    // The default keeps tours on demand; it must not silence helpful tips.
    expect(guidance.tipsMaySpeak(loadGuidance())).toBe(true);
    for (const mode of ["offer", "auto", "off"] as const) {
      setGuidanceMode(mode);
      expect(guidance.tipsMaySpeak(loadGuidance())).toBe(mode !== "off");
    }
    guidance.resetGuidanceMode();
    expect(loadGuidance()).toMatchObject({ mode: "auto", chosen: false });
    expect(guidance.tipsMaySpeak(loadGuidance())).toBe(true);
  });

  it("remembers an answered tour once", () => {
    guidance.rememberTourAnswered("vault.item.first");
    guidance.rememberTourAnswered("vault.item.first");
    expect(loadGuidance().tours).toEqual(["vault.item.first"]);
    expect(JSON.parse(guidance.guidanceSeams.read() ?? "{}").tours).toEqual([
      "vault.item.first",
    ]);
  });

  it("remembers a recommendation that was made", () => {
    guidance.rememberRecommendationMade("backups");
    expect(loadGuidance().recommendations).toEqual(["backups"]);
  });

  it("keeps ids only", () => {
    guidance.rememberTourAnswered("how do I reset my bank password?");
    expect(loadGuidance().tours).toEqual([]);
    expect(
      guidance.parseGuidance(
        JSON.stringify({ mode: "loud", tours: ["ok.id", 4, "Not An Id"] }),
      ),
    ).toEqual({ ...empty, tours: ["ok.id"] });
  });

  it("treats a corrupt record as empty", () => {
    expect(guidance.parseGuidance("{")).toEqual(guidance.parseGuidance(null));
    expect(guidance.parseGuidance("[]")).toEqual(guidance.parseGuidance(null));
  });

  it("changes mode and tells subscribers", () => {
    const heard = vi.fn();
    const stop = guidance.subscribeGuidance(heard);
    setGuidanceMode("offer");
    setGuidanceMode("offer");
    stop();
    setGuidanceMode("off");
    expect(heard).toHaveBeenCalledTimes(1);
    expect(loadGuidance().mode).toBe("off");
  });

  it("forgets answers and keeps the mode", () => {
    setGuidanceMode("auto");
    guidance.rememberTourAnswered("vault.export");
    guidance.rememberRecommendationMade("backups");
    guidance.forgetGuidanceAnswers();
    expect(loadGuidance()).toEqual({ ...empty, chosen: true });
  });

  it("survives storage that throws", () => {
    const unavailable = () => {
      throw new Error("no storage");
    };
    guidance.guidanceSeams.read = unavailable;
    guidance.guidanceSeams.write = unavailable;
    expect(() => guidance.rememberTourAnswered("vault.lock")).not.toThrow();
    expect(loadGuidance().mode).toBe("auto");
  });
});
