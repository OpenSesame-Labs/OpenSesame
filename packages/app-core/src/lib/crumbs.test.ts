import { isString } from "@opensesame/os-domain";
import { beforeAll, describe, expect, it } from "vitest";
import { registerLegacyShellData } from "./contributions.test-support.js";
import {
  type Crumb,
  accessImportPath,
  accessIsImportCeremony,
  accessIsNewCeremony,
  accessNewPath,
  settingsCategoryFromLocation as categoryAt,
  crumbsFor,
  settingsCategoryFromHash,
  settingsFileRoute,
  settingsPath,
} from "./crumbs.js";
import { retiredSettingsAddress } from "./settings-retired.js";

// Vitest runs the returned revoke function when the suite ends.
beforeAll(registerLegacyShellData);

const settings = { label: "Settings", to: "/settings" };
const providerAliases = ["connections", "connectivity", "taskbus"];
const features = "/settings/features";
const integrations = "/settings/integrations";
const github = "/settings/connections/github";

describe("settings rest paths", () => {
  it("reads a category from the path, then the hash", () => {
    for (const category of ["features", "integrations", "security"]) {
      const path = `/settings/${category}`;
      expect(categoryAt(path, "#danger"), path).toBe(category);
    }
    expect(categoryAt(github, "#danger")).toBe("integrations");
    expect(categoryAt(settings.to, "#security")).toBe("security");
    expect(settingsCategoryFromHash("#import")).toBeNull();
    expect(categoryAt(settings.to, "")).toBe("general");
  });

  it("maps legacy hashes onto rest paths", () => {
    expect(settingsCategoryFromHash("#github-backup")).toBeNull();
    for (const alias of providerAliases)
      expect(settingsCategoryFromHash(`#${alias}`)).toBe("integrations");
    expect(settingsCategoryFromHash("#capabilities")).toBe("features");
    for (const category of ["features", "integrations"]) {
      const path = `/settings/${category}`;
      expect(settingsPath(category)).toBe(path);
      expect(categoryAt(path, "")).toBe(category);
    }
    expect(settingsPath("general")).toBe("/settings");
  });
});

function trail(
  input: Parameters<typeof crumbsFor>,
  ...expected: (Crumb | string)[]
) {
  expect(crumbsFor(...input), input[0]).toEqual(
    expected.map((crumb) => (isString(crumb) ? { label: crumb } : crumb)),
  );
}

describe("crumbsFor", () => {
  const vault = { label: "Vault", to: "/vault" };
  const work = { folderName: "Work", folderId: "fld_1" };
  it("is a single current crumb on a section home", () => {
    const homes = ["Vault", "Connections", "Settings", "Identity", "Access"];
    for (const label of homes) trail([`/${label.toLowerCase()}`], label);
    const access = { label: "Access", to: "/access" };
    for (const label of ["new", "import"])
      trail([`/access/${label}`], access, label);
    const connectors = { label: "connectors", to: "/access/connectors" };
    trail(["/access/connectors/new"], access, connectors, "new");
    expect(accessNewPath("grants")).toBe("/access/new");
    expect(accessNewPath("connectors")).toBe("/access/connectors/new");
    expect(accessImportPath()).toBe("/access/import");
    expect(accessIsNewCeremony("/access/new")).toBe(true);
    expect(accessIsNewCeremony("/access/connectors/new")).toBe(true);
    expect(accessIsNewCeremony("/access/connectors")).toBe(false);
    expect(accessIsImportCeremony("/access/import")).toBe(true);
  });

  it("links ancestors on vault rest paths", () => {
    trail(["/vault/health"], vault, "Password health");
    for (const path of ["/vault/new/account", "/vault/new/login"])
      trail([path], vault, "New account");
    const item = { itemName: "Work SSH" };
    const folder = { label: "Work", to: "/vault?folder=fld_1" };
    const context = { ...item, ...work };
    trail(["/vault/itm_1", "", context], vault, folder, "Work SSH");
    trail(["/vault/itm_1/edit", "", item], vault, "Work SSH", "Edit");
  });

  it("links vault filters and folders", () => {
    const filtered = (filter: string, label: string) =>
      trail(["/vault", `?f=${filter}`], vault, label);
    filtered("account", "Accounts");
    filtered("owned", "Owned by me");
    filtered("trash", "Trash");
    trail(["/vault", "?folder=fld_1", work], vault, "Work");
  });

  it("links connection rest paths", () => {
    const root = { label: "Connections", to: "/connections" };
    const provider = { label: "GitHub", to: "/connections/github" };
    const context = { providerName: "GitHub", connectionName: "prod" };
    trail([provider.to], root, "github");
    trail([`${provider.to}/conn_1`, "", context], root, provider, "prod");
  });

  it("links settings rest paths", () => {
    // A connector page's parent is the page that configures it.
    const parent = { label: "Integrations", to: integrations };
    const provider = { label: "github", to: github };
    trail([integrations], settings, "Integrations");
    trail([github], settings, parent, "github");
    trail([`${github}/conn_1`], settings, parent, provider, "conn_1");
  });
});

describe("a settings directory's config.yaml", () => {
  it("is a file inside its directory, whose category it keeps", () => {
    const config = (to: string, label: string) =>
      trail([to, "?file=config.yaml"], settings, { label, to }, "config.yaml");
    config(settings.to, "General");
    config(features, "Features");
    config("/settings/security", "Security");
    config(integrations, "Integrations");
  });
});

describe("any file a settings directory keeps", () => {
  it("is addressed on its directory's route, and named by its file", () => {
    const path = "settings/item-types/builtin/wifi.json";
    expect(settingsFileRoute("item-types", path)).toBe(
      "/settings/item-types?file=settings%2Fitem-types%2Fbuiltin%2Fwifi.json",
    );
    const query = `?file=${encodeURIComponent(path)}`;
    const crumbs = crumbsFor("/settings/item-types", query);
    expect(crumbs[2]).toEqual({ label: "wifi.json" });
  });
});

describe("a link to a retired Settings address", () => {
  const old = "/settings/capabilities";
  const backups = `${integrations}#integration-backups`;
  function check(link: string, expected: string | null) {
    const { pathname, search, hash } = new URL(link, "https://example.test");
    expect(retiredSettingsAddress(pathname, search, hash), link).toBe(expected);
  }

  it("reads Capabilities as Features", () => {
    for (const link of [old, `${old}/`, "/settings#capabilities"])
      check(link, features);
  });

  it("keeps a switch's section on Features, under the same anchor", () => {
    for (const id of ["feature-identity", "instance-policy", "feature-guests"])
      check(`${old}#${id}`, `${features}#${id}`);
  });

  it("sends a built-in function's section to Integrations", () => {
    const ids = [
      "encryption",
      "backups",
      "password-managers",
      "cloud-secret-storage",
    ];
    for (const id of ids)
      check(`${old}#feature-${id}`, `${integrations}#integration-${id}`);
  });

  it("keeps the removed local-storage section on the general Features fallback", () => {
    const anchor = "#feature-local-storage";
    check(old + anchor, features + anchor);
  });

  it("sends a bare connector family to its tile list on Integrations", () => {
    check(`${old}#backup_recovery`, `${integrations}#backup_recovery`);
    check("/settings/connections#wallet", `${integrations}#wallet`);
  });

  it("reads the older provider categories as Integrations, to their section", () => {
    for (const alias of providerAliases)
      check(`/settings/${alias}`, integrations);
    check("/settings/backups", backups);
    check(
      "/settings#cloud-secrets",
      `${integrations}#integration-cloud-secret-storage`,
    );
  });

  it("moves a capability document with its directory", () => {
    const plan = (category: string) =>
      `?file=settings%2F${category}%2Feffective-plan.yaml`;
    check(old + plan("capabilities"), features + plan("features"));
    check(`${old}?file=config.yaml`, `${features}?file=config.yaml`);
  });

  it("leaves a current address, a connector's page and other categories alone", () => {
    const unchanged = [
      features,
      backups,
      github,
      `${github}/work`,
      "/settings/security",
      "/settings#unlock",
      "/settings",
      "/vault",
    ];
    for (const link of unchanged) check(link, null);
  });
});
