/** @vitest-environment jsdom */

import { createItem } from "@opensesame/vault-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { vaultStore } from "../../lib/vault/store.js";
import { guideNavigationPath } from "./vault-routes.js";

const here = (pathname: string, search = "") => ({ pathname, search });

function holding(...items: ReturnType<typeof createItem>[]) {
  return vi
    .spyOn(vaultStore, "getSnapshot")
    .mockReturnValue({ ...vaultStore.getSnapshot(), items });
}

afterEach(() => vi.restoreAllMocks());

describe("where a tour's navigate goes", () => {
  it("leaves an ordinary route as it is", () => {
    expect(guideNavigationPath("/vault", here("/settings"))).toBe("/vault");
    expect(guideNavigationPath("/vault/health", here("/vault"))).toBe(
      "/vault/health",
    );
  });

  it("opens the list pane, not a phone's section tree", () => {
    expect(guideNavigationPath("/vault/list", here("/vault"))).toBe(
      "/vault?f=all",
    );
    // Already standing on a list: nothing moves.
    expect(
      guideNavigationPath("/vault/list", here("/vault", "?f=favorites")),
    ).toBeNull();
  });

  it("keeps the chosen type in the general item walkthrough", () => {
    expect(
      guideNavigationPath(
        "/vault/list",
        here("/vault", "?f=note"),
        "vault.item.create",
      ),
    ).toBeNull();
  });

  it.each([
    "gate.front-door",
    "vault.item.first",
    "vault.item.existing",
    "vault.item.password-options",
  ])("opens an account-producing list for the %s walkthrough", (goal) => {
    expect(
      guideNavigationPath("/vault/list", here("/vault", "?f=note"), goal),
    ).toBe("/vault?f=account");
    expect(
      guideNavigationPath(
        "/vault/list",
        here("/vault", "?f=account&folder=old"),
        goal,
      ),
    ).toBe("/vault?f=account");
    expect(
      guideNavigationPath("/vault/list", here("/vault", "?f=account"), goal),
    ).toBeNull();
  });

  it("opens the first item that is not in the trash", () => {
    const trashed = {
      ...createItem("secret", "gone"),
      id: "itm_gone",
      deletedAt: "2026-09-01T00:00:00Z",
    };
    const live = { ...createItem("secret", "here"), id: "itm_live" };
    holding(trashed, live);
    expect(guideNavigationPath("/vault/item", here("/vault"))).toBe(
      "/vault/itm_live",
    );
  });

  it("opens an account with both copy controls for the copy tutorial", () => {
    const secret = { ...createItem("secret", "First"), id: "itm_secret" };
    const incomplete = {
      ...createItem("account", "No password"),
      id: "itm_empty",
      username: "user",
    };
    const account = createItem("account", "Ready");
    const method = account.methods[0];
    if (method?.type !== "password") throw new Error("missing password method");
    const ready = {
      ...account,
      id: "itm_ready",
      username: "user",
      methods: [
        {
          ...method,
          generator: { id: "manual" as const },
          secret: "example",
          pepper: false,
        },
      ],
    };
    holding(secret, incomplete, ready);
    expect(
      guideNavigationPath(
        "/vault/item",
        here("/vault/itm_secret"),
        "vault.item.copy",
      ),
    ).toBe("/vault/itm_ready");
    expect(
      guideNavigationPath(
        "/vault/item",
        here("/vault/itm_ready"),
        "vault.item.copy",
      ),
    ).toBeNull();
  });

  it("opens an item that actually has the control the tutorial needs", () => {
    const drop = { ...createItem("drop", "A"), id: "itm_drop" };
    const note = { ...createItem("note", "B"), id: "itm_note" };
    const secret = {
      ...createItem("secret", "C"),
      id: "itm_secret",
      value: "example",
    };
    holding(drop, note, secret);
    expect(
      guideNavigationPath(
        "/vault/item",
        here("/vault/itm_drop"),
        "vault.item.edit",
      ),
    ).toBe("/vault/itm_note");
    expect(
      guideNavigationPath(
        "/vault/item",
        here("/vault/itm_note"),
        "vault.item.share",
      ),
    ).toBe("/vault/itm_secret");
  });

  it("stays on the item that is already open", () => {
    holding({ ...createItem("secret", "one"), id: "itm_one" });
    expect(guideNavigationPath("/vault/item", here("/vault/itm_other"))).toBe(
      null,
    );
  });

  it("goes nowhere when there is no item to open", () => {
    holding();
    expect(guideNavigationPath("/vault/item", here("/vault"))).toBeNull();
    holding({
      ...createItem("secret", "gone"),
      deletedAt: "2026-09-01T00:00:00Z",
    });
    expect(guideNavigationPath("/vault/item", here("/vault"))).toBeNull();
  });

  it("opens the trash, and stays in it", () => {
    expect(guideNavigationPath("/vault/trash", here("/vault"))).toBe(
      "/vault?f=trash",
    );
    expect(
      guideNavigationPath("/vault/trash", here("/vault", "?f=trash")),
    ).toBeNull();
  });
});
