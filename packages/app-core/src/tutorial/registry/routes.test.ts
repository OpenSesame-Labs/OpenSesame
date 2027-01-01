/** @vitest-environment jsdom */

import {
  GUIDE_LANG_HEADER,
  compileGuide,
  isGuideRouteId,
} from "@opensesame/guide-lang";
import { SUPPORT_LIMITS } from "@opensesame/support-agent";
import { type VaultItem, createItem } from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { plainAccount } from "../../lib/account.test-support.js";
import { vaultStore } from "../../lib/vault/store.js";
import { registerTutorialRealm } from "./optional-tutorials.test-support.js";
import {
  CORE_GUIDE_ROUTES,
  GUIDE_OVERLAY_ROUTES,
  guideRouteForLocation,
  guideRouteForPath,
  guideRouteWithin,
  isKnownGuideRoute,
  mergedGuideRoutes,
  scopeApplies,
} from "./routes.js";
import { guideNavigationPath } from "./vault-routes.js";

// A route belongs to the capability that owns the screen. The realm is the
// whole authored set; the core-only default is asserted on its own below.
describe("guide route registry", () => {
  beforeEach(() => registerTutorialRealm());

  it("declares only ids the guide grammar accepts (checked here, not at load)", () => {
    for (const route of mergedGuideRoutes()) {
      expect(isGuideRouteId(route.id), route.id).toBe(true);
    }
  });

  it("declares each route once", () => {
    const ids = mergedGuideRoutes().map((route) => route.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(isKnownGuideRoute(id)).toBe(true);
  });

  it("keeps the fully activated route registry within the model budget", () => {
    expect(mergedGuideRoutes().length).toBeLessThanOrEqual(
      SUPPORT_LIMITS.maxRoutes,
    );
  });

  it("maps a deep path to its longest declared prefix", () => {
    expect(guideRouteForPath("/vault/abc/edit")).toBe("/vault");
    for (const path of [
      "/identity/authorize",
      "/settings/connections/github",
      "/connections/github",
    ])
      expect(guideRouteForPath(path)).toBe(path);
    expect(isKnownGuideRoute("/nowhere")).toBe(false);
  });
});

describe("a core-only plan", () => {
  it("declares the shell's own routes and nothing a capability owns", () => {
    expect(mergedGuideRoutes()).toEqual(CORE_GUIDE_ROUTES);
    expect(isKnownGuideRoute("/connections")).toBe(false);
    expect(isKnownGuideRoute("/identity/authorize")).toBe(false);
    expect(isKnownGuideRoute("/vault")).toBe(true);
    expect(isKnownGuideRoute("/settings/security")).toBe(true);
  });

  it("names the local AI settings view without registering other capability pages", () => {
    const route = "/settings/features/ai/support.local-ai";
    expect(isKnownGuideRoute(route)).toBe(true);
    expect(guideRouteForPath(route)).toBe(route);
    expect(guideRouteForLocation(`${route}/details`)).toBe(route);
    for (const unknown of [
      "/settings/features/ai",
      "/settings/features/ai/support.remote-ai",
      `${route}/details`,
      `${route}-other`,
    ]) {
      expect(isKnownGuideRoute(unknown), unknown).toBe(false);
    }
  });

  it("compiles navigation and a wait against the core AI settings descriptor", () => {
    const route = "/settings/features/ai/support.local-ai";
    const result = compileGuide(
      [
        GUIDE_LANG_HEADER,
        'goal "settings.ai"',
        `navigate "${route}"`,
        `wait route "${route}" timeout=1000`,
      ].join("\n"),
      {
        goals: ["settings.ai"],
        targets: [],
        routes: mergedGuideRoutes().map((entry) => entry.id),
        predicates: [],
      },
    );
    expect(result).toEqual({
      ok: true,
      program: {
        version: 1,
        goal: "settings.ai",
        instructions: [
          { kind: "navigate", route },
          { kind: "wait", subject: "route", route, timeoutMs: 1000 },
        ],
      },
    });
  });
});

describe("where the person stands, to the precision a tour needs", () => {
  it("tells the list, an item's pane and the trash apart", () => {
    expect(guideRouteForLocation("/vault")).toBe("/vault");
    // A named filter is the list pane — on a phone the bare /vault is the
    // section tree, where the list and New item are not mounted.
    for (const search of ["?f=favorites", "?f=all", "?folder=f_1"]) {
      expect(guideRouteForLocation("/vault", search), search).toBe(
        "/vault/list",
      );
    }
    expect(guideRouteForLocation("/vault", "?f=trash")).toBe("/vault/trash");
    expect(guideRouteForLocation("/vault/itm_1")).toBe("/vault/item");
    expect(guideRouteForLocation("/vault/itm_1/")).toBe("/vault/item");
    expect(guideRouteForLocation("/vault/itm_1", "?f=trash")).toBe(
      "/vault/item",
    );
  });

  it("keeps the screens that are not an item's pane where they were", () => {
    expect(guideRouteForLocation("/vault/health")).toBe("/vault/health");
    // The new-item editor reports as the list it opens from, so a tour
    // standing on the list never navigates an unsaved draft away.
    expect(guideRouteForLocation("/vault/new/login")).toBe("/vault/list");
    expect(guideRouteForLocation("/vault/new")).toBe("/vault/list");
    expect(guideRouteForLocation("/vault/itm_1/edit")).toBe("/vault");
    expect(guideRouteForLocation("/settings/security")).toBe(
      "/settings/security",
    );
  });

  it("names both places as routes a tour may go to, inside the vault", () => {
    for (const route of ["/vault/item", "/vault/trash"]) {
      expect(isKnownGuideRoute(route)).toBe(true);
      expect(guideRouteWithin(route, "/vault")).toBe(true);
    }
  });
});

describe("the gates are routes (ADR 0166)", () => {
  it("declares every gate it names, so page context never falls back to the vault", () => {
    for (const gate of [
      "/unlock/door",
      "/unlock/form",
      "/unlock/passkey",
      "/unlock/signin",
      "/setup/choose",
      "/setup/capabilities",
      "/setup/identity",
      "/setup/connectors",
    ]) {
      expect(isKnownGuideRoute(gate), gate).toBe(true);
      expect(GUIDE_OVERLAY_ROUTES.has(gate), gate).toBe(true);
    }
  });

  it("keeps the authored routes inside the budget a model is told, with room to spare", () => {
    const revoke = registerTutorialRealm();
    try {
      expect(mergedGuideRoutes().length).toBeLessThanOrEqual(
        SUPPORT_LIMITS.maxRoutes - 4,
      );
    } finally {
      revoke();
    }
  });
});

describe("what applies where", () => {
  it("applies a named scope to its own screen and to every screen within it", () => {
    expect(scopeApplies(["/unlock"], "/unlock/door")).toBe(true);
    expect(scopeApplies(["/unlock/door"], "/unlock/door")).toBe(true);
    expect(scopeApplies(["/unlock/door"], "/unlock/form")).toBe(false);
    expect(scopeApplies(["/setup/identity"], "/setup")).toBe(false);
  });

  it("applies no scope to the shell, and to no gate", () => {
    expect(scopeApplies([], "/vault")).toBe(true);
    expect(scopeApplies([], "/settings/security")).toBe(true);
    for (const gate of GUIDE_OVERLAY_ROUTES) {
      expect(scopeApplies([], gate), gate).toBe(false);
    }
  });
});

describe("where a tour's navigate goes", () => {
  function holding(...items: VaultItem[]) {
    vi.spyOn(vaultStore, "getSnapshot").mockReturnValue({
      ...vaultStore.getSnapshot(),
      items,
    });
  }
  afterEach(() => vi.restoreAllMocks());

  function navigate(route: string, from = "/vault", goal?: string) {
    const { pathname, search } = new URL(from, "https://example.com");
    return guideNavigationPath(route, { pathname, search }, goal);
  }

  it("leaves an ordinary route as it is", () => {
    expect(navigate("/vault", "/settings")).toBe("/vault");
    expect(navigate("/vault/health")).toBe("/vault/health");
  });

  const list = (search = "", goal?: string) =>
    navigate("/vault/list", `/vault${search}`, goal);
  it("opens the list pane, not a phone's section tree", () => {
    expect(list()).toBe("/vault?f=all");
    expect(list("?f=favorites")).toBeNull();
  });
  it("keeps the chosen type in the general item walkthrough", () => {
    expect(list("?f=note", "vault.item.create")).toBeNull();
  });
  it.each([
    "gate.front-door",
    "vault.item.first",
    "vault.item.existing",
    "vault.item.password-options",
  ])("opens an account-producing list for the %s walkthrough", (goal) => {
    for (const search of ["?f=note", "?f=account&folder=old"]) {
      expect(list(search, goal), search).toBe("/vault?f=account");
    }
    expect(list("?f=account", goal)).toBeNull();
  });

  const item = (from?: string, goal?: string) =>
    navigate("/vault/item", from, goal);
  const trashed = () => ({
    ...createItem("secret", "gone"),
    deletedAt: "2026-09-01T00:00:00Z",
  });
  it("opens the first item that is not in the trash", () => {
    holding(
      { ...trashed(), id: "itm_gone" },
      { ...createItem("secret", "here"), id: "itm_live" },
    );
    expect(item()).toBe("/vault/itm_live");
  });

  it("opens an account with both copy controls for the copy tutorial", () => {
    const username = "user";
    holding(
      { ...createItem("secret", "First"), id: "itm_secret" },
      { ...createItem("account", "No password"), id: "itm_empty", username },
      { ...plainAccount("Ready", "example", { username }), id: "itm_ready" },
    );
    expect(item("/vault/itm_secret", "vault.item.copy")).toBe(
      "/vault/itm_ready",
    );
    expect(item("/vault/itm_ready", "vault.item.copy")).toBeNull();
  });

  it("opens an item that actually has the control the tutorial needs", () => {
    holding(
      { ...createItem("drop", "A"), id: "itm_drop" },
      { ...createItem("note", "B"), id: "itm_note" },
      { ...createItem("secret", "C"), id: "itm_secret", value: "example" },
    );
    expect(item("/vault/itm_drop", "vault.item.edit")).toBe("/vault/itm_note");
    expect(item("/vault/itm_note", "vault.item.share")).toBe(
      "/vault/itm_secret",
    );
  });

  it("stays on the item that is already open", () => {
    holding({ ...createItem("secret", "one"), id: "itm_one" });
    expect(item("/vault/itm_other")).toBeNull();
  });

  it("goes nowhere when there is no item to open", () => {
    holding();
    expect(item()).toBeNull();
    holding(trashed());
    expect(item()).toBeNull();
  });

  it("opens the trash, and stays in it", () => {
    expect(navigate("/vault/trash")).toBe("/vault?f=trash");
    expect(navigate("/vault/trash", "/vault?f=trash")).toBeNull();
  });
});
