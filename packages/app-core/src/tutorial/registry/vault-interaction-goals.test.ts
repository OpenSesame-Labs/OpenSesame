/** @vitest-environment jsdom */

import { AUTHORED_GUIDE_LIMITS, compileGuide } from "@opensesame/guide-lang";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { tutorialLibrary } from "./areas.js";
import { DROPS_GOALS } from "./drops-catalog.js";
import {
  FIRST_ACCOUNT_EDITOR_GUIDE,
  FIRST_ITEM_GUIDE,
  FIRST_VAULT_PACK_GUIDE,
  FIRST_VAULT_SHELL_GUIDE,
  firstVaultGateGuide,
} from "./first-vault-guide.js";
import { CORE_GUIDE_GOALS, guideGoal, guideGoalIds } from "./goals.js";
import { KEYBOARD_GOALS } from "./keyboard-goals.js";
import { registerTutorialRealm } from "./optional-tutorials.test-support.js";
import {
  provideGuideDeviceForm,
  registerGuidePredicates,
} from "./predicates.js";
import { mergedGuideRoutes } from "./routes.js";
import * as state from "./state.js";
import { guideTargetIds, mountGuideTarget } from "./targets.js";
import { VAULT_ITEM_GOALS } from "./vault-item-goals.js";

const GOALS = [...VAULT_ITEM_GOALS, ...DROPS_GOALS, ...KEYBOARD_GOALS];

function itemGoal(id: string) {
  return GOALS.find((goal) => goal.id === id);
}
function itemGuide(id: string) {
  return itemGoal(id)?.guide ?? "";
}
describe("the tutorials for what a person does with an item", () => {
  beforeEach(() => {
    useCatalog();
    const original = {
      narrow: state.readGuidePredicate("shell.narrow"),
      keys: state.readGuidePredicate("shell.keys"),
      touch: state.readGuidePredicate("shell.touch"),
    };
    return () => provideGuideDeviceForm(() => original);
  });
  it("offers trash before the first item is trashed, and restore when trash exists", () => {
    const listed = (held: string[]) =>
      tutorialLibrary("/vault", { holds: (id) => held.includes(id) }).flatMap(
        (group) => group.tutorials.map((entry) => entry.goal.id),
      );
    expect(listed(["vault.has-items"])).toContain("vault.item.trash");
    expect(listed(["vault.has-items"])).not.toContain("vault.item.restore");
    expect(listed(["vault.has-trash"])).toContain("vault.item.restore");
  });

  it("are offered from the library, never chosen by a model for a screen", () => {
    for (const goal of GOALS) {
      expect(goal.libraryOnly, goal.id).toBe(true);
    }
  });

  it("require only predicates the registry declares", () => {
    for (const goal of GOALS) {
      for (const predicate of goal.requires ?? []) {
        expect(state.isKnownGuidePredicate(predicate), goal.id).toBe(true);
      }
    }
  });

  it("open the place a control is in before they point at it", () => {
    const places: readonly [prefix: string, route: string][] = [
      ["item.", "/vault/item"],
      ["trash.", "/vault/trash"],
    ];
    for (const goal of GOALS) {
      let here = "";
      for (const line of goal.guide.split("\n")) {
        const navigate = /^navigate "([^"]+)"/.exec(line);
        if (navigate?.[1]) here = navigate[1];
        const point = /^focus "([^"]+)"/.exec(line);
        for (const [prefix, route] of places) {
          if (point?.[1]?.startsWith(prefix)) {
            expect(here, `${goal.id} points at ${point[1]}`).toBe(route);
          }
        }
      }
    }
  });

  it("only point at a locked key: none waits for it to be pressed", () => {
    // Trash, share and delete are locked (ADR 0156). A tour that waited for
    // the person to press one would be asking for it.
    for (const id of [
      "vault.item.trash",
      "vault.item.restore",
      "vault.item.share",
    ]) {
      const goal = itemGoal(id);
      expect(goal, id).toBeDefined();
      expect(goal?.guide, id).not.toMatch(/^wait target /m);
    }
  });

  it("requires desktop actions as well as phone actions", () => {
    for (const id of [
      "vault.item.favorite",
      "vault.item.accounts",
      "vault.item.copy",
      "vault.item.edit",
    ]) {
      const guide = itemGuide(id);
      const steps = guide.split("\n");
      for (const [index, line] of steps.entries()) {
        const target = /^focus "([^"]+)"/.exec(line)?.[1];
        if (target === "item.editor.name") {
          expect(steps[index + 1], id).toContain('focus "item.editor.save"');
          continue;
        }
        if (target)
          expect(steps[index + 1], id).toContain(
            `wait target "${target}" event=activate`,
          );
      }
    }
  });

  it("searches all items without making phone users choose Favorites", () => {
    provideGuideDeviceForm(() => ({ narrow: true, keys: false, touch: true }));
    const find = itemGoal("vault.item.find");
    expect(find?.guide).toContain('focus "shell.command-bar"');
    expect(find?.guide).not.toContain("vault.filter");
  });

  it("opens the phone filter sheet before asking for Favorites or Accounts", () => {
    provideGuideDeviceForm(() => ({ narrow: true, keys: true, touch: false }));
    for (const [id, target] of [
      ["vault.item.favorite", "vault.filter.favorites"],
      ["vault.item.accounts", "vault.filter.logins"],
    ]) {
      const guide = itemGuide(id);
      expect(guide).toContain('navigate "/vault/list"');
      expect(guide).toContain('wait target "vault.filter" event=activate');
      expect(guide).toContain(`wait target "${target}" event=activate`);
      expect(guide.indexOf('focus "vault.filter"')).toBeLessThan(
        guide.indexOf(`focus "${target}"`),
      );
    }
    provideGuideDeviceForm(() => ({ narrow: false, keys: true, touch: true }));
    expect(itemGoal("vault.item.favorite")?.guide).not.toContain(
      'focus "vault.filter"',
    );
  });

  it("does not ask to open a filter sheet that is already open", () => {
    provideGuideDeviceForm(() => ({ narrow: true, keys: true }));
    const opener = document.createElement("button");
    const favorite = document.createElement("a");
    document.body.append(opener, favorite);
    const unbindOpen = mountGuideTarget("vault.filter", opener);
    const unbindFavorite = mountGuideTarget("vault.filter.favorites", favorite);
    try {
      const guide = () => itemGuide("vault.item.favorite");
      expect(guide()).not.toContain('focus "vault.filter"');
      opener.style.display = "none";
      expect(guide()).toContain('focus "vault.filter"');
    } finally {
      unbindFavorite();
      unbindOpen();
      opener.remove();
      favorite.remove();
    }
  });

  it("chooses touch instructions by pointer, including on wide touchscreens", () => {
    const goals = [...GOALS, ...CORE_GUIDE_GOALS];
    const guide = (id: string) =>
      goals.find((goal) => goal.id === id)?.guide ?? "";
    provideGuideDeviceForm(() => ({ narrow: false, keys: true, touch: true }));
    for (const id of [
      "vault.item.create",
      "vault.item.copy",
      "vault.item.edit",
      "vault.item.favorite",
      "vault.item.trash",
      "vault.item.restore",
      "vault.item.share",
    ]) {
      expect(guide(id), id).not.toMatch(
        /\bpress [ensrxuy] (?:on|in|with|twice)/i,
      );
    }
    provideGuideDeviceForm(() => ({ narrow: true, keys: true, touch: false }));
    for (const id of [
      "vault.item.create",
      "vault.item.copy",
      "vault.item.edit",
    ]) {
      expect(guide(id)).not.toMatch(/press [nuey] /i);
    }
    expect(guide("vault.keys.move")).toContain("press y on a row");
  });
});

function liveVocabulary() {
  return {
    goals: guideGoalIds(),
    targets: guideTargetIds(),
    routes: mergedGuideRoutes().map((route) => route.id),
    predicates: state.guidePredicateIds(),
  };
}

const continuations = [FIRST_VAULT_SHELL_GUIDE, FIRST_VAULT_PACK_GUIDE];
const passwordGuides = [FIRST_ITEM_GUIDE, ...continuations];

function focusedTargets(guide: string) {
  return [...guide.matchAll(/focus "([^"]+)"/g)].map((hit) => hit[1]);
}
function useCatalog() {
  registerGuidePredicates();
  onTestFinished(registerTutorialRealm());
}
function expectCompiles(source: string, id?: string) {
  expect(
    compileGuide(source, liveVocabulary(), AUTHORED_GUIDE_LIMITS),
    id,
  ).toMatchObject({ ok: true });
}

it("compiles every first-vault continuation against the live catalog", () => {
  useCatalog();
  for (const source of [firstVaultGateGuide(), ...continuations])
    expectCompiles(source);
});

it("walks the create page and nothing else before the vault opens", () => {
  const guide = firstVaultGateGuide();
  expect(focusedTargets(guide)).toEqual(["unlock.create"]);
  expect(guide).toContain('wait state "vault.unlocked" is=true');
  expect(FIRST_VAULT_SHELL_GUIDE).not.toContain("editor.generate-password");
  expect(FIRST_VAULT_SHELL_GUIDE).toContain('focus "item.copy-generated"');
});

it("holds every way of making a vault until one is open", () => {
  useCatalog();
  const known = vi.spyOn(state, "isKnownGuidePredicate").mockReturnValue(true);
  const read = vi
    .spyOn(state, "readGuidePredicate")
    .mockImplementation((id) => id === "vault.empty");
  onTestFinished(() => {
    known.mockRestore();
    read.mockRestore();
  });
  for (const id of ["gate.unlock.passkey", "gate.unlock"]) {
    const guide = guideGoal(id)?.guide ?? "";
    expect(guide, id).toContain('wait state "vault.unlocked" is=true');
    expect(guide, id).not.toContain("unlock.seal-ack");
    expectCompiles(guide, id);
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
    ...passwordGuides,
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
  for (const guide of passwordGuides) {
    const focused = focusedTargets(guide);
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
