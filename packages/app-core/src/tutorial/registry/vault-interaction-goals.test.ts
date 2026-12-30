/** @vitest-environment jsdom */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tutorialLibrary } from "./areas.js";
import { DROPS_GOALS } from "./drops-catalog.js";
import { CORE_GUIDE_GOALS } from "./goals.js";
import { KEYBOARD_GOALS } from "./keyboard-goals.js";
import { registerTutorialRealm } from "./optional-tutorials.test-support.js";
import {
  provideGuideDeviceForm,
  registerGuidePredicates,
} from "./predicates.js";
import { isKnownGuidePredicate } from "./state.js";
import { mountGuideTarget } from "./targets.js";
import { VAULT_ITEM_GOALS } from "./vault-item-goals.js";

const GOALS = [...VAULT_ITEM_GOALS, ...DROPS_GOALS, ...KEYBOARD_GOALS];

let revokeRealm = () => {};
beforeAll(() => {
  registerGuidePredicates();
  revokeRealm = registerTutorialRealm();
});
afterAll(() => {
  provideGuideDeviceForm(() => ({ narrow: false, keys: true }));
  revokeRealm();
});

const lines = (guide: string) => guide.split("\n");

describe("the tutorials for what a person does with an item", () => {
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
        expect(isKnownGuidePredicate(predicate), goal.id).toBe(true);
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
      for (const line of lines(goal.guide)) {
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
      const goal = GOALS.find((candidate) => candidate.id === id);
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
      const guide = GOALS.find((goal) => goal.id === id)?.guide ?? "";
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
    const find = GOALS.find((goal) => goal.id === "vault.item.find");
    expect(find?.guide).toContain('focus "shell.command-bar"');
    expect(find?.guide).not.toContain("vault.filter");
    provideGuideDeviceForm(() => ({ narrow: false, keys: true }));
  });

  it("opens the phone filter sheet before asking for Favorites or Accounts", () => {
    provideGuideDeviceForm(() => ({ narrow: true, keys: true, touch: false }));
    for (const [id, target] of [
      ["vault.item.favorite", "vault.filter.favorites"],
      ["vault.item.accounts", "vault.filter.logins"],
    ]) {
      const guide = GOALS.find((goal) => goal.id === id)?.guide ?? "";
      expect(guide).toContain('navigate "/vault/list"');
      expect(guide).toContain('wait target "vault.filter" event=activate');
      expect(guide).toContain(`wait target "${target}" event=activate`);
      expect(guide.indexOf('focus "vault.filter"')).toBeLessThan(
        guide.indexOf(`focus "${target}"`),
      );
    }
    provideGuideDeviceForm(() => ({ narrow: false, keys: true, touch: true }));
    expect(
      GOALS.find((goal) => goal.id === "vault.item.favorite")?.guide,
    ).not.toContain('focus "vault.filter"');
  });

  it("does not ask to open a filter sheet that is already open", () => {
    provideGuideDeviceForm(() => ({ narrow: true, keys: true }));
    const opener = document.createElement("button");
    const favorite = document.createElement("a");
    document.body.append(opener, favorite);
    const unbindOpen = mountGuideTarget("vault.filter", opener);
    const unbindFavorite = mountGuideTarget("vault.filter.favorites", favorite);
    try {
      const guide = () =>
        GOALS.find((goal) => goal.id === "vault.item.favorite")?.guide ?? "";
      expect(guide()).not.toContain('focus "vault.filter"');
      opener.style.display = "none";
      expect(guide()).toContain('focus "vault.filter"');
    } finally {
      unbindFavorite();
      unbindOpen();
      opener.remove();
      favorite.remove();
      provideGuideDeviceForm(() => ({ narrow: false, keys: true }));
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
