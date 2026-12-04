/** @vitest-environment jsdom */
import { AUTHORED_GUIDE_LIMITS, compileGuide } from "@opensesame/guide-lang";
import { expect, it, vi } from "vitest";
import * as itemKinds from "../../lib/item-kinds.js";
import { tutorialStepCount } from "./areas.js";
import {
  FIRST_VAULT_GATE_WALK_STEPS,
  FIRST_VAULT_PACK_GUIDE,
  FIRST_VAULT_PIN_STEPS,
  FIRST_VAULT_SHELL_GUIDE,
  FIRST_VAULT_SIGN_IN_PASSKEY_STEPS,
  FIRST_VAULT_SIGN_IN_PIN_STEPS,
  firstVaultGateGuide,
  firstVaultInitialGateSteps,
  firstVaultSealRoadSteps,
  firstVaultSetupRoad,
  firstVaultSignInGuide,
} from "./first-vault-guide.js";
import { guideGoalIds } from "./goals.js";
import { registerTutorialRealm } from "./optional-tutorials.test-support.js";
import { registerGuidePredicates } from "./predicates.js";
import { mergedGuideRoutes } from "./routes.js";
import * as state from "./state.js";
import { guideTargetIds } from "./targets.js";

function liveVocabulary() {
  return {
    goals: guideGoalIds(),
    targets: guideTargetIds(),
    routes: mergedGuideRoutes().map((route) => route.id),
    predicates: state.guidePredicateIds(),
  };
}

it("compiles every first-vault continuation against the live catalog", () => {
  registerGuidePredicates();
  const revoke = registerTutorialRealm();
  try {
    for (const source of [
      // Every build composes the PIN road: a passkey count leaves it out,
      // never the guide.
      firstVaultGateGuide(),
      FIRST_VAULT_SHELL_GUIDE,
      FIRST_VAULT_PACK_GUIDE,
      firstVaultSignInGuide(),
    ]) {
      expect(
        compileGuide(source, liveVocabulary(), AUTHORED_GUIDE_LIMITS),
      ).toMatchObject({ ok: true });
    }
  } finally {
    revoke();
  }
});

it("names the setup road the installation can take", () => {
  const creatable = vi.spyOn(itemKinds, "isCreatableItemKind");
  creatable.mockImplementation((kind) => kind !== "account");
  expect(firstVaultSetupRoad()).toBe("minimal");
  expect(firstVaultGateGuide()).toContain('focus "setup.minimal"');
  expect(firstVaultGateGuide()).toContain("Select Minimal");
  // Minimal asks once before it commits: its step holds until the choice has
  // landed on the sign-in screen, not on the first tap of the road.
  expect(firstVaultGateGuide()).toMatch(
    /focus "setup\.minimal"[^\n]*\nwait target "unlock\.local-only" event=appear/,
  );
  expect(firstVaultGateGuide()).not.toContain(
    'wait target "setup.minimal" event=activate',
  );
  creatable.mockImplementation((kind) => kind === "account");
  expect(firstVaultSetupRoad()).toBe("default");
  expect(firstVaultGateGuide()).toContain('focus "setup.default"');
  // A road that commits on tap still completes on the tap.
  expect(firstVaultGateGuide()).toContain(
    'wait target "setup.default" event=activate',
  );
  creatable.mockImplementation(
    (kind) => kind === "account" || kind === "environment",
  );
  expect(firstVaultSetupRoad()).toBe("full");
  expect(firstVaultGateGuide()).toContain('focus "setup.full"');
  creatable.mockRestore();
});

it("leads with a passkey and names PIN only as the PRF fallback", () => {
  expect(firstVaultGateGuide()).toContain("Seal with passkey");
  expect(firstVaultGateGuide()).toContain(
    "If it fails or is unavailable, select PIN.",
  );
  expect(firstVaultGateGuide()).not.toContain('focus "unlock.seal-pin"');
  expect(firstVaultGateGuide()).toContain('focus "unlock.seal-actions"');
  expect(firstVaultSignInGuide()).toContain('focus "unlock.local-only"');
  expect(FIRST_VAULT_SHELL_GUIDE).toContain('focus "editor.generate-password"');
  expect(FIRST_VAULT_SHELL_GUIDE).toContain('focus "item.copy-generated"');
});

it.each([true, false])(
  "authors the PIN seal beats after the seal decision on every build: passkey %s",
  (passkey) => {
    registerGuidePredicates();
    const revoke = registerTutorialRealm();
    const known = vi
      .spyOn(state, "isKnownGuidePredicate")
      .mockReturnValue(true);
    const read = vi.spyOn(state, "readGuidePredicate").mockReturnValue(passkey);
    try {
      const vocabulary = liveVocabulary();
      for (const guide of [firstVaultGateGuide(), firstVaultSignInGuide()]) {
        expect(guide).toContain('focus "unlock.seal-actions"');
        expect(guide).toContain('wait state "vault.unlocked" is=true');
        // The decision names PIN as the fallback, so its beats are written on
        // a passkey build too; they open only for the person who selects PIN.
        expect(guide).toContain(
          'wait target "unlock.seal-pin-entry" event=appear',
        );
        for (const step of FIRST_VAULT_PIN_STEPS) {
          expect(guide).toContain(step);
        }
        expect(
          compileGuide(guide, vocabulary, AUTHORED_GUIDE_LIMITS),
        ).toMatchObject({ ok: true });
      }
    } finally {
      known.mockRestore();
      read.mockRestore();
      revoke();
    }
  },
);

it("leaves the PIN seal beats out of a passkey count once, and only out of the count", () => {
  const known = vi.spyOn(state, "isKnownGuidePredicate").mockReturnValue(true);
  const read = vi.spyOn(state, "readGuidePredicate");
  try {
    for (const passkey of [true, false]) {
      read.mockReturnValue(passkey);
      // The road is authored whole on both builds: nothing is dropped where
      // the guide is written, so the walks measure the same on each.
      const road = firstVaultSealRoadSteps();
      expect(road[0]).toBe(
        'wait target "unlock.seal-pin-entry" event=appear timeout=60000',
      );
      for (const step of FIRST_VAULT_PIN_STEPS) {
        expect(road).toContain(step);
      }
      expect(road.at(-1)).toBe(
        'wait state "vault.unlocked" is=true timeout=60000',
      );
      expect(tutorialStepCount(firstVaultSignInGuide())).toBe(
        FIRST_VAULT_SIGN_IN_PIN_STEPS,
      );
      expect(tutorialStepCount(firstVaultGateGuide())).toBe(
        FIRST_VAULT_GATE_WALK_STEPS,
      );
      // The PIN beats come out of the count exactly once, and only where a
      // passkey can seal: the count is never taken below the walk itself.
      expect(firstVaultInitialGateSteps(FIRST_VAULT_SIGN_IN_PIN_STEPS)).toBe(
        passkey
          ? FIRST_VAULT_SIGN_IN_PASSKEY_STEPS
          : FIRST_VAULT_SIGN_IN_PIN_STEPS,
      );
      expect(firstVaultInitialGateSteps(FIRST_VAULT_GATE_WALK_STEPS)).toBe(
        passkey
          ? FIRST_VAULT_GATE_WALK_STEPS - FIRST_VAULT_PIN_STEPS.length
          : FIRST_VAULT_GATE_WALK_STEPS,
      );
      expect(
        firstVaultInitialGateSteps(FIRST_VAULT_PIN_STEPS.length, passkey),
      ).toBe(FIRST_VAULT_PIN_STEPS.length);
    }
  } finally {
    known.mockRestore();
    read.mockRestore();
  }
});
