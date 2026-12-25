/** @vitest-environment jsdom */
import { AUTHORED_GUIDE_LIMITS, compileGuide } from "@opensesame/guide-lang";
import { newPasswordMethod } from "@opensesame/vault-core";
import { expect, it, vi } from "vitest";
import {
  FIRST_ITEM_GUIDE,
  FIRST_VAULT_PACK_GUIDE,
  FIRST_VAULT_SHELL_GUIDE,
  firstVaultGateGuide,
} from "./first-vault-guide.js";
import { guideGoal, guideGoalIds } from "./goals.js";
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
      firstVaultGateGuide(),
      FIRST_VAULT_SHELL_GUIDE,
      FIRST_VAULT_PACK_GUIDE,
    ]) {
      expect(
        compileGuide(source, liveVocabulary(), AUTHORED_GUIDE_LIMITS),
      ).toMatchObject({ ok: true });
    }
  } finally {
    revoke();
  }
});

it("walks the create page and nothing else before the vault opens", () => {
  const guide = firstVaultGateGuide();
  expect([...guide.matchAll(/focus "([^"]+)"/g)].map((hit) => hit[1])).toEqual([
    "unlock.create-password",
    "unlock.create-confirm",
    "unlock.create",
  ]);
  expect(guide).toContain('wait state "vault.unlocked" is=true');
  expect(FIRST_VAULT_SHELL_GUIDE).toContain('focus "item.editor.password"');
  // Next stays gated (`tour.action`) until the password is left or generated.
  // The generate key is not the wait: its activation used to fire on the
  // first character and move focus before the rest of the password was typed.
  expect(FIRST_VAULT_SHELL_GUIDE).toContain(
    'wait state "guide.text-ready.item.editor.name" is=true',
  );
  expect(FIRST_VAULT_SHELL_GUIDE).toContain(
    'wait state "guide.text-ready.item.editor.username" is=true',
  );
  expect(FIRST_ITEM_GUIDE).not.toContain("Select Next when you are done");
  for (const guide of [
    FIRST_VAULT_SHELL_GUIDE,
    FIRST_ITEM_GUIDE,
    FIRST_VAULT_PACK_GUIDE,
  ]) {
    expect(guide).toContain('wait state "editor.password.committed" is=true');
    expect(guide).not.toContain('wait target "editor.generate-password"');
  }
  expect(FIRST_VAULT_SHELL_GUIDE).toContain('focus "item.copy-generated"');
});

it("holds every way of making a vault until one is open", () => {
  registerGuidePredicates();
  const revoke = registerTutorialRealm();
  const known = vi.spyOn(state, "isKnownGuidePredicate").mockReturnValue(true);
  const read = vi
    .spyOn(state, "readGuidePredicate")
    .mockImplementation((id) => id === "vault.empty");
  try {
    for (const id of ["gate.unlock.passkey", "gate.unlock"]) {
      const guide = guideGoal(id)?.guide ?? "";
      expect(guide, id).toContain('wait state "vault.unlocked" is=true');
      expect(guide, id).not.toContain("unlock.seal-ack");
      expect(
        compileGuide(guide, liveVocabulary(), AUTHORED_GUIDE_LIMITS),
        id,
      ).toMatchObject({ ok: true });
    }
  } finally {
    known.mockRestore();
    read.mockRestore();
    revoke();
  }
});

it("never ends the sign-in tour on a screen with no vault and no next step", () => {
  expect(guideGoal("gate.sign-in")?.guide).toContain(
    'wait target "unlock.create-password" event=appear',
  );
});

const ADVANCED_PASSWORD_TOUR_MARKERS = [
  "editor.password-options",
  "editor.pepper-options",
  "password-options-open",
  "Turn it off",
  "pepper is on",
] as const;

const newAccountIncludesPepper = newPasswordMethod(
  "walk",
  "1970-01-01T00:00:00.000Z",
).pepper;

it("keeps advanced password settings out of the default first-item walk", () => {
  for (const guide of [
    FIRST_ITEM_GUIDE,
    FIRST_VAULT_SHELL_GUIDE,
    FIRST_VAULT_PACK_GUIDE,
  ]) {
    for (const marker of ADVANCED_PASSWORD_TOUR_MARKERS) {
      expect(guide, marker).not.toContain(marker);
    }
    const copy =
      guide.match(/focus "item\.copy-generated" "([^"]*)"/)?.[1] ?? "";
    if (newAccountIncludesPepper) {
      expect(copy).toMatch(/pepper/i);
    } else {
      expect(copy).not.toMatch(/pepper/i);
    }
    expect(guide).toContain('focus "item.editor.username"');
    expect(guide).toContain('focus "item.editor.password"');
    expect(guide).toContain('success "Copied."');
  }
});
