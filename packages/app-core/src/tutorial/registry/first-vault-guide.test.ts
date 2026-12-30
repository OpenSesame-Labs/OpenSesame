/** @vitest-environment jsdom */
import { AUTHORED_GUIDE_LIMITS, compileGuide } from "@opensesame/guide-lang";
import { expect, it, vi } from "vitest";
import {
  FIRST_ACCOUNT_EDITOR_GUIDE,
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
    "unlock.create",
  ]);
  expect(guide).toContain('wait state "vault.unlocked" is=true');
  expect(FIRST_VAULT_SHELL_GUIDE).not.toContain("editor.generate-password");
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

it("explains verification and the next step without timing out the provider", () => {
  const guide = guideGoal("gate.sign-in")?.guide;
  expect(guide).toContain("human check");
  expect(guide).toContain("Create my vault and approve the passkey prompt");
  expect(guide).toContain('wait target "unlock.signin" event=disappear');
  expect(guide).not.toContain("unlock.local-only");
  expect(guideGoal("gate.local-only")?.guide).toContain("unlock.local-only");
});

it("lets people skip the account name but requires a username", () => {
  for (const guide of [
    FIRST_ACCOUNT_EDITOR_GUIDE,
    FIRST_ITEM_GUIDE,
    FIRST_VAULT_SHELL_GUIDE,
    FIRST_VAULT_PACK_GUIDE,
    guideGoal("vault.item.existing")?.guide ?? "",
  ]) {
    const steps = guide.split("\n");
    const name = steps.findIndex((line) =>
      line.startsWith('focus "item.editor.name"'),
    );
    expect(name).toBeGreaterThanOrEqual(0);
    expect(steps[name + 1]).toContain('focus "item.editor.username"');
    expect(steps[name + 2]).toContain(
      'wait target "item.editor.username" event=ready',
    );
  }
});

it("keeps password options and pepper out of the first-password walk", () => {
  for (const guide of [
    FIRST_ITEM_GUIDE,
    FIRST_VAULT_SHELL_GUIDE,
    FIRST_VAULT_PACK_GUIDE,
  ]) {
    const focused = [...guide.matchAll(/focus "([^"]+)"/g)].map(
      (hit) => hit[1],
    );
    expect(focused).not.toContain("editor.password-options");
    expect(focused).not.toContain("editor.pepper-options");
    expect(guide).not.toMatch(
      /pepper|editor.generate-password|editor.password-options-open/i,
    );
    expect(guide).toContain("secret ending");
    expect(guide).toContain("every time you sign in");
    expect(focused).toEqual(
      expect.arrayContaining([
        "item.editor.name",
        "item.editor.username",
        "item.editor.save",
        "item.copy-generated",
      ]),
    );
  }
  const options = guideGoal("vault.item.password-options")?.guide ?? "";
  expect(options).toContain('focus "editor.password-options"');
  expect(options).toContain('focus "editor.pepper-options"');
});
