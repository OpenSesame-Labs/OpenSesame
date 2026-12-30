import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerLegacyShellData } from "./contributions.test-support.js";
import {
  accessImportPath,
  accessIsImportCeremony,
  accessIsNewCeremony,
  accessNewPath,
  crumbsFor,
  settingsCategoryFromHash,
  settingsCategoryFromLocation,
  settingsFileRoute,
  settingsPath,
} from "./crumbs.js";

// Connections, Access, Identity and Wallet are contributed sections; a crumb
// path under one of them exists only while its capability is in the plan.
let revoke = () => {};
beforeAll(() => {
  revoke = registerLegacyShellData();
});
afterAll(() => revoke());

const settings = { label: "Settings", to: "/settings" };

describe("settings rest paths", () => {
  it("reads a category from the path, then the hash", () => {
    for (const [path, category] of [
      ["/settings/features", "features"],
      ["/settings/integrations", "integrations"],
      ["/settings/security", "security"],
      ["/settings/connections/github", "integrations"],
    ] as const) {
      expect(settingsCategoryFromLocation(path, "#danger"), path).toBe(
        category,
      );
    }
    expect(settingsCategoryFromLocation("/settings", "#security")).toBe(
      "security",
    );
    expect(settingsCategoryFromHash("#import")).toBeNull();
    expect(settingsCategoryFromLocation("/settings", "")).toBe("general");
  });

  it("maps legacy hashes onto rest paths", () => {
    expect(settingsCategoryFromHash("#github-backup")).toBeNull();
    expect(settingsCategoryFromHash("#taskbus")).toBe("integrations");
    expect(settingsCategoryFromHash("#connectivity")).toBe("integrations");
    expect(settingsCategoryFromHash("#connections")).toBe("integrations");
    expect(settingsCategoryFromHash("#capabilities")).toBe("features");
    for (const category of ["features", "integrations"]) {
      const path = `/settings/${category}`;
      expect(settingsPath(category)).toBe(path);
      expect(settingsCategoryFromLocation(path, "")).toBe(category);
    }
    expect(settingsPath("general")).toBe("/settings");
  });
});

describe("crumbsFor", () => {
  const vault = { label: "Vault", to: "/vault" };
  it("is a single current crumb on a section home", () => {
    for (const label of [
      "Vault",
      "Connections",
      "Settings",
      "Identity",
      "Access",
    ]) {
      const path = `/${label.toLowerCase()}`;
      expect(crumbsFor(path), path).toEqual([{ label }]);
    }
    const access = { label: "Access", to: "/access" };
    for (const label of ["new", "import"]) {
      expect(crumbsFor(`/access/${label}`)).toEqual([access, { label }]);
    }
    expect(crumbsFor("/access/connectors/new")).toEqual([
      access,
      { label: "connectors", to: "/access/connectors" },
      { label: "new" },
    ]);
    expect(accessNewPath("grants")).toBe("/access/new");
    expect(accessNewPath("connectors")).toBe("/access/connectors/new");
    expect(accessImportPath()).toBe("/access/import");
    expect(accessIsNewCeremony("/access/new")).toBe(true);
    expect(accessIsNewCeremony("/access/connectors/new")).toBe(true);
    expect(accessIsNewCeremony("/access/connectors")).toBe(false);
    expect(accessIsImportCeremony("/access/import")).toBe(true);
  });

  it("links ancestors on vault rest paths", () => {
    expect(crumbsFor("/vault/health")).toEqual([
      vault,
      { label: "Password health" },
    ]);
    for (const path of ["/vault/new/account", "/vault/new/login"]) {
      expect(crumbsFor(path)).toEqual([vault, { label: "New account" }]);
    }
    expect(
      crumbsFor("/vault/itm_1", "", {
        itemName: "Work SSH",
        folderName: "Work",
        folderId: "fld_1",
      }),
    ).toEqual([
      vault,
      { label: "Work", to: "/vault?folder=fld_1" },
      { label: "Work SSH" },
    ]);
    expect(
      crumbsFor("/vault/itm_1/edit", "", { itemName: "Work SSH" }),
    ).toEqual([vault, { label: "Work SSH" }, { label: "Edit" }]);
  });

  it("links vault filters and folders", () => {
    for (const [filter, label] of [
      ["?f=account", "Accounts"],
      ["?f=owned", "Owned by me"],
      ["?f=trash", "Trash"],
    ] as const) {
      expect(crumbsFor("/vault", filter), filter).toEqual([vault, { label }]);
    }
    expect(
      crumbsFor("/vault", "?folder=fld_1", {
        folderName: "Work",
        folderId: "fld_1",
      }),
    ).toEqual([vault, { label: "Work" }]);
  });

  it("links connection rest paths", () => {
    expect(crumbsFor("/connections/github")).toEqual([
      { label: "Connections", to: "/connections" },
      { label: "github" },
    ]);
    expect(
      crumbsFor("/connections/github/conn_1", "", {
        providerName: "GitHub",
        connectionName: "prod",
      }),
    ).toEqual([
      { label: "Connections", to: "/connections" },
      { label: "GitHub", to: "/connections/github" },
      { label: "prod" },
    ]);
  });

  it("links settings rest paths", () => {
    expect(crumbsFor("/settings/integrations")).toEqual([
      settings,
      { label: "Integrations" },
    ]);
    // A connector page's parent is the page that configures it.
    expect(crumbsFor("/settings/connections/github")).toEqual([
      settings,
      { label: "Integrations", to: "/settings/integrations" },
      { label: "github" },
    ]);
    expect(crumbsFor("/settings/connections/github/conn_1")).toEqual([
      settings,
      { label: "Integrations", to: "/settings/integrations" },
      { label: "github", to: "/settings/connections/github" },
      { label: "conn_1" },
    ]);
  });
});

describe("a settings directory's config.yaml", () => {
  it("is a file inside its directory, whose category it keeps", () => {
    for (const [path, label] of [
      ["/settings", "General"],
      ["/settings/features", "Features"],
      ["/settings/security", "Security"],
      ["/settings/integrations", "Integrations"],
    ] as const) {
      expect(crumbsFor(path, "?file=config.yaml"), path).toEqual([
        settings,
        { label, to: path },
        { label: "config.yaml" },
      ]);
    }
  });
});

describe("any file a settings directory keeps", () => {
  it("is addressed on its directory's route, and named by its file", () => {
    const path = "settings/item-types/builtin/wifi.json";
    expect(settingsFileRoute("item-types", path)).toBe(
      "/settings/item-types?file=settings%2Fitem-types%2Fbuiltin%2Fwifi.json",
    );
    expect(
      crumbsFor("/settings/item-types", `?file=${encodeURIComponent(path)}`)[2],
    ).toEqual({ label: "wifi.json" });
  });
});
