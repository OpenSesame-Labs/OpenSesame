import { describe, expect, it, vi } from "vitest";
import { FEATURES } from "./capabilities/features.js";
import { INTEGRATIONS } from "./capabilities/integrations.js";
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

const pick = (
  trigger: RecommendationTrigger,
  given: RecommendationFacts,
  made: ReadonlySet<string>,
) => pickRecommendation(trigger, given, made, RECOMMENDATIONS);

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
    expect(pick("password.generated", facts(), new Set())?.id).toBe(
      "password-reset",
    );
  });

  it("moves on to the runtime once the feature is on but not ready", () => {
    const on = facts({
      featureOn: (id) => id === "password-reset",
      passwordResetBlocker: "runtime",
    });
    expect(pick("password.generated", on, new Set())?.id).toBe(
      "password-reset-runtime",
    );
  });

  it("names the model, not the runtime, when a model is what is missing", () => {
    const on = facts({
      featureOn: (id) => id === "password-reset",
      passwordResetBlocker: "model",
    });
    expect(pick("password.generated", on, new Set())?.id).toBe(
      "password-reset-model",
    );
  });

  it("recommends nothing about password reset once it can run", () => {
    const ready = facts({
      featureOn: (id) => id === "password-reset" || id === "security-checks",
      passwordResetBlocker: null,
    });
    expect(pick("password.generated", ready, new Set())).toBeNull();
  });

  it("offers backups on opening the vault, a save, an export and an import", () => {
    for (const act of [
      "vault.opened",
      "item.saved",
      "vault.exported",
      "vault.imported",
    ] as const) {
      expect(pick(act, facts(), new Set())?.id).toBe("backups");
    }
  });

  it("does not offer backups that are already saved", () => {
    const saved = facts({ backupSaved: true });
    expect(pick("vault.exported", saved, new Set())).toBeNull();
    expect(pick("vault.opened", saved, new Set())).toBeNull();
    expect(pick("item.saved", saved, new Set())?.id).toBe("breach-checks");
  });

  it("offers backups on opening the vault only the first time", () => {
    const made = new Set(["backups"]);
    expect(pick("vault.opened", facts(), made)).toBeNull();
  });

  it("asks for a recovery key before anything else, until there is one", () => {
    const bare = facts({ recoveryKeySaved: false });
    expect(pick("vault.opened", bare, new Set())?.id).toBe("recovery-key");
    expect(pick("vault.opened", facts(), new Set())?.id).toBe("backups");
  });

  it("makes each recommendation once", () => {
    const made = new Set(["backups", "breach-checks"]);
    expect(pick("item.saved", facts(), made)?.id).toBe("autofill");
    made.add("autofill");
    expect(pick("item.saved", facts(), made)).toBeNull();
  });

  it("never names a feature this build cannot switch on", () => {
    const bare = facts({
      featureAvailable: () => false,
      integrationDrawn: () => false,
    });
    for (const act of RECOMMENDATION_TRIGGERS) {
      expect(pick(act, bare, new Set()), act).toBeNull();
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
