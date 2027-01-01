import { type AccountItem, createItem } from "@opensesame/vault-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { plainAccount } from "../lib/account.test-support.js";
import {
  registerLegacyJumps,
  registerLegacyTabPaths,
} from "../lib/contributions.test-support.js";
import { shareReachSeams } from "../lib/local-share-reach.js";
import { vaultStore } from "../lib/vault/store.js";
import { LOGIN_DRAFT_TOOLS } from "./login-tools.js";
import {
  navigationPaths,
  navigationTool,
  webmcpNavigationSeam,
} from "./navigation.js";
import {
  OPEN_REVEAL_TOOL,
  VAULT_TOOLS,
  resetTotpRateLimitForTests,
} from "./vault-tools.js";

const original = webmcpNavigationSeam.navigate;
/**
 * Sections and their tabs are `command-path` contributions now, so the tool's
 * destination table is whatever the approved capabilities registered: the
 * five section paths from each section's owner, and one tab path per tab
 * from the capability that draws it. This suite registers what a full plan's
 * modules do. Nothing registered is the other end of the same contract — the
 * refusal cases below rely on it, and an excluded capability's section is
 * then not a destination at all.
 */
describe("WebMCP navigation", () => {
  let revokes: readonly (() => void)[] = [];
  beforeEach(() => {
    revokes = [registerLegacyJumps(), registerLegacyTabPaths()];
  });
  afterEach(() => {
    for (const revoke of revokes) revoke();
    revokes = [];
    webmcpNavigationSeam.navigate = original;
  });

  it("opens validated public prefills without allowing secrets or automatic submission", async () => {
    const navigate = vi.fn();
    webmcpNavigationSeam.navigate = navigate;
    await navigationTool.execute({
      section: "/vault/new",
      itemType: "account",
      prefill: {
        name: "Example",
        username: "public_alias",
        uri: "https://example.com",
      },
    });
    expect(navigate).toHaveBeenCalledWith(
      "/vault/new/account?name=Example&username=public_alias&uri=https%3A%2F%2Fexample.com",
    );
    for (const prefill of [
      { password: "sentinel" },
      { submit: "true" },
      { uri: "https://example.com?token=sentinel" },
      { name: 5 },
    ]) {
      await expect(
        navigationTool.execute({ section: "/vault/new", prefill }),
      ).rejects.toThrow("invalid_prefill");
    }
    await expect(
      navigationTool.execute({ section: "/settings", prefill: { name: "no" } }),
    ).rejects.toThrow("invalid_prefill");
    expect(navigate).toHaveBeenCalledOnce();
  });
  it("opens every authored destination, including real section tabs", async () => {
    const navigate = vi.fn();
    webmcpNavigationSeam.navigate = navigate;
    for (const section of navigationPaths()) {
      await navigationTool.execute({ section });
      expect(navigate).toHaveBeenLastCalledWith(section);
    }
    expect(navigationPaths()).toContain("/access?view=requests");
    expect(navigationPaths()).toContain("/identity?view=devices");
    expect(navigationPaths()).toContain("/settings/security");
  });

  it.each([
    "https://attacker.invalid",
    "//attacker.invalid",
    "/vault/../settings",
    "/vault?token=abc",
    "/settings/nope",
  ])("refuses unrecognized destination %s", async (section) => {
    await expect(navigationTool.execute({ section })).rejects.toThrow(
      "unknown_section",
    );
  });

  it("locks the ceremony to an installed type and refuses invalid types", async () => {
    const navigate = vi.fn();
    webmcpNavigationSeam.navigate = navigate;
    await navigationTool.execute({
      section: "/vault/new",
      itemType: "account",
    });
    expect(navigate).toHaveBeenCalledWith("/vault/new/account");
    // The retired name still opens the account ceremony.
    await navigationTool.execute({ section: "/vault/new", itemType: "login" });
    expect(navigate).toHaveBeenLastCalledWith("/vault/new/account");
    await expect(
      navigationTool.execute({
        section: "/vault/new",
        itemType: "not-installed",
      }),
    ).rejects.toThrow("invalid_item_type_destination");
    await expect(
      navigationTool.execute({ section: "/settings", itemType: "login" }),
    ).rejects.toThrow("invalid_item_type_destination");
  });

  it("refuses unknown item routes and edit without an item", async () => {
    await expect(
      navigationTool.execute({
        section: "/vault",
        itemId: "missing",
        edit: true,
      }),
    ).rejects.toThrow("invalid_item_destination");
    await expect(
      navigationTool.execute({ section: "/vault", edit: true }),
    ).rejects.toThrow("edit_requires_item");
  });

  describe("item routes honor share reach", () => {
    const item = createItem("account", "Bank");

    beforeEach(() => {
      openVault([item]);
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("denies a member with no share, for real and unknown ids alike", async () => {
      memberWithoutShares();
      const navigate = vi.fn();
      webmcpNavigationSeam.navigate = navigate;
      for (const itemId of [item.id, "missing"]) {
        for (const edit of [false, true]) {
          await expect(
            navigationTool.execute({ section: "/vault", itemId, edit }),
          ).rejects.toThrow("share_grant_denied");
        }
      }
      expect(navigate).not.toHaveBeenCalled();
    });

    it("opens the item for an operator", async () => {
      asOperator();
      const navigate = vi.fn();
      webmcpNavigationSeam.navigate = navigate;
      await navigationTool.execute({ section: "/vault", itemId: item.id });
      expect(navigate).toHaveBeenCalledWith(`/vault/${item.id}`);
    });
  });
});

function tool(name: string) {
  const found = VAULT_TOOLS.find((entry) => entry.name === name);
  if (!found) throw new Error(`missing tool ${name}`);
  return found;
}

function openLogin() {
  const item = plainAccount("Bank", "hunter2", { totp: "JBSWY3DPEHPK3PXP" });
  openVault([item]);
  return item;
}
function asOperator() {
  vi.spyOn(shareReachSeams, "resolveCurrentAccessRole").mockResolvedValue(
    "operator",
  );
  vi.spyOn(shareReachSeams, "canAccess").mockReturnValue(true);
}
function totp(itemId: string) {
  return tool("opensesame_totp_code").execute({ itemId });
}

function openVault(items: AccountItem[]): void {
  const snapshot = vaultStore.getSnapshot();
  vi.spyOn(vaultStore, "getSnapshot").mockReturnValue({
    ...snapshot,
    status: "unlocked",
    tomb: "personal",
    guest: false,
    items,
  });
  vi.spyOn(vaultStore, "activeTomb").mockReturnValue("personal");
}

/** A member with a session and no share covering anything. */
function memberWithoutShares(): void {
  vi.spyOn(shareReachSeams, "resolveCurrentAccessRole").mockResolvedValue(
    "member",
  );
  vi.spyOn(shareReachSeams, "canAccess").mockReturnValue(false);
  vi.spyOn(shareReachSeams, "currentSession").mockReturnValue({
    principalId: "member-1",
    accessToken: "",
    issuerOrigin: "https://id.example",
  });
  vi.spyOn(shareReachSeams, "listLocalShares").mockResolvedValue([]);
}

describe("item-addressed vault tools honor share reach", () => {
  beforeEach(() => {
    resetTotpRateLimitForTests();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    resetTotpRateLimitForTests();
  });

  it("refuses a TOTP code for an item outside the actor's shares", async () => {
    const item = openLogin();
    memberWithoutShares();
    await expect(totp(item.id)).rejects.toThrow("share_grant_denied");
  });

  it("does not spend the rate limit on a denied TOTP request", async () => {
    const item = openLogin();
    memberWithoutShares();
    await expect(totp(item.id)).rejects.toThrow("share_grant_denied");
    vi.spyOn(shareReachSeams, "canAccess").mockReturnValue(true);
    const result = await totp(item.id);
    expect(result).toMatchObject({ itemId: item.id });
  });

  it("still issues a code to an operator", async () => {
    const item = openLogin();
    asOperator();
    const result = await totp(item.id);
    expect(result).toMatchObject({ itemId: item.id });
  });

  it("refuses to open the reveal ceremony for an item outside the shares", async () => {
    const item = openLogin();
    memberWithoutShares();
    const navigate = vi
      .spyOn(webmcpNavigationSeam, "navigate")
      .mockImplementation(() => {});
    await expect(
      Promise.resolve(OPEN_REVEAL_TOOL.execute({ itemId: item.id })),
    ).rejects.toThrow("share_grant_denied");
    expect(navigate).not.toHaveBeenCalled();
  });

  it("refuses a missing id and a real id alike for an unshared member", async () => {
    const item = openLogin();
    memberWithoutShares();
    vi.spyOn(webmcpNavigationSeam, "navigate").mockImplementation(() => {});
    const itemTools = [
      tool("opensesame_vault_item_read"),
      tool("opensesame_vault_item_write"),
      tool("opensesame_totp_code"),
      OPEN_REVEAL_TOOL,
    ];
    for (const entry of itemTools) {
      for (const itemId of [item.id, "no-such-item"]) {
        const args =
          entry.name === "opensesame_vault_item_write"
            ? { itemId, name: "Renamed" }
            : { itemId };
        await expect(Promise.resolve(entry.execute(args))).rejects.toThrow(
          "share_grant_denied",
        );
      }
    }
  });
});

describe("the retired login name", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("still filters a search to accounts, and the draft tool keeps its id", async () => {
    const item = openLogin();
    asOperator();
    const found = await tool("opensesame_vault_search").execute({
      kind: "login",
    });
    expect(JSON.stringify(found)).toContain(item.id);
    expect(LOGIN_DRAFT_TOOLS.map((entry) => entry.name)).toEqual([
      "opensesame_login_draft",
    ]);
  });
});
