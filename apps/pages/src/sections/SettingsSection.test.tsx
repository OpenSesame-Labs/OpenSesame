/** @vitest-environment jsdom */

import { itemManifest } from "@opensesame/app-core/lib/item-kinds.test-support.js";
import { settingsSeams } from "@opensesame/app-core/lib/settings.js";
import { defaultPrefs } from "@opensesame/app-core/lib/vault/prefs.js";
import { registerOptionalTutorials } from "@opensesame/app-core/tutorial/registry/optional-tutorials.test-support.js";
import { installItemType, syncInstalledTypes } from "@opensesame/vault-core";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { vaultHooksSeams } from "../lib/vault/hooks.js";
import { type SettingsPanels, SettingsSection } from "./SettingsSection.js";
import { PURGE_CONFIRM } from "./vault/vault-menu.js";

const VEHICLE_TYPE = itemManifest({
  id: "vehicle",
  title: "Vehicle",
  extension: ".vehicle",
  summary: "A vehicle and its plate.",
  fields: [{ id: "plate", type: "string", label: "Plate" }],
  native: { secret: null, trailer: [{ key: "plate", field: "plate" }] },
  subtitle: ["plate"],
});

const stubPanels: SettingsPanels = {
  UnlockMethodsPanel: () => <div data-testid="unlock-methods-panel" />,
  InstallPanel: () => <div data-testid="install-panel" />,
  VaultsPanel: () => <div data-testid="vaults-panel" />,
};
const endpoints = {
  hostApi: "http://127.0.0.1:8787",
  identityApi: "http://127.0.0.1:8788",
  daemonApi: "http://127.0.0.1:18790",
  capabilityConnectors: { encryption: { providerId: "webcrypto" } },
};

beforeEach(() => {
  const originalHooks = { ...vaultHooksSeams };
  const originalSettings = { ...settingsSeams };
  const theme = document.documentElement.getAttribute("data-theme");
  const revokeTutorials = registerOptionalTutorials();
  Object.assign(settingsSeams, {
    loadSettings: () => ({ ...endpoints }),
    saveSettings: vi.fn(),
  });
  return () => {
    cleanup();
    syncInstalledTypes({});
    revokeTutorials();
    vi.unstubAllGlobals();
    Object.assign(vaultHooksSeams, originalHooks);
    Object.assign(settingsSeams, originalSettings);
    if (theme === null) document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", theme);
  };
});

type TestItem = { id: string; name?: string; deletedAt?: string };

function renderSettings(entry = "", items: TestItem[] = []) {
  const vault = {
    prefs: { ...defaultPrefs },
    items,
    folders: [],
    header: { wrap: {}, kdf: { iterations: 600_000 } },
  };
  const store = {
    commitPrefs: vi.fn(async () => undefined),
    writePrefsSource: vi.fn(async () => undefined),
    readPrefsSource: vi.fn(async () => null),
    activeTomb: () => "personal",
    destroy: vi.fn(),
    emptyTrash: vi.fn(),
    purgeItem: vi.fn(),
    restoreItem: vi.fn(),
  };
  Object.assign(vaultHooksSeams, {
    useVault: () => vault,
    useVaultStore: () => store,
  });
  const path = entry.startsWith("/") ? entry : `/settings${entry}`;
  render(
    <MemoryRouter initialEntries={[path]}>
      <SettingsSection panels={stubPanels} />
    </MemoryRouter>,
  );
  return store;
}

const userTabs = ["Keybindings", "Vaults"];
const vaultTabs = [
  "General",
  "Security",
  "Item types",
  "Features",
  "Integrations",
  "Danger",
];
const sections = () =>
  within(screen.getByRole("navigation", { name: "Settings sections" }));
const heading = (name: string) =>
  expect(screen.getByRole("heading", { name })).toBeTruthy();
function clickButton(name: string | RegExp, container?: HTMLElement) {
  const scope = container ? within(container) : screen;
  return userEvent.click(scope.getByRole("button", { name }));
}

describe("SettingsSection", () => {
  it("opens on General with appearance and locking controls", () => {
    renderSettings();
    heading("Appearance");
    heading("Locking");
    // Child panels from other categories stay unmounted.
    expect(screen.queryByTestId("unlock-methods-panel")).toBeNull();
    expect(screen.queryByTestId("taskbus-panel")).toBeNull();
  });

  it("switches theme and locking preferences", async () => {
    const store = renderSettings();
    await clickButton(/Night/i);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    const choose = (label: RegExp, value: string) =>
      userEvent.selectOptions(screen.getByLabelText(label), value);
    const toggle = (label: RegExp) =>
      userEvent.click(screen.getByLabelText(label));
    await choose(/Lock after inactivity/i, "60");
    await choose(/Clear copied secrets after/i, "0");
    await toggle(/Lock when this tab goes to the background/i);
    await toggle(/Also sign out of Identity when the vault locks/i);
    for (const change of [
      { theme: "dark" },
      { autoLockMinutes: 60 },
      { clipboardClearSeconds: 0 },
      { lockOnHide: true },
      { signOutOnLock: true },
    ])
      expect(store.commitPrefs).toHaveBeenCalledWith(
        expect.objectContaining(change),
      );
  });

  it.each([
    ["draws Vault Settings on its own page", "", "Vault Settings", vaultTabs],
    [
      "draws User Settings on its own page",
      "/settings/keybindings",
      "User Settings",
      userTabs,
    ],
    [
      "opens Vaults in User Settings, not in the vault's tabs",
      "/settings/vaults",
      "User Settings",
      userTabs,
    ],
  ] as const)("%s", (_, path, title, links) => {
    renderSettings(path);
    heading(title);
    expect(
      screen.queryByRole("navigation", { name: "Settings area" }),
    ).toBeNull();
    const tabs = sections();
    expect(tabs.getAllByRole("link").map((link) => link.textContent)).toEqual(
      links,
    );
    if (path === "/settings/vaults")
      expect(
        tabs.getByRole("link", { name: "Vaults" }).getAttribute("aria-current"),
      ).toBe("page");
  });

  it("activates categories from the hash and the nav", async () => {
    // `#taskbus` is a legacy Connections hash; Connections is Integrations now.
    renderSettings("#taskbus");
    expect(screen.getByTestId("integrations-panel")).toBeTruthy();
    const nav = screen.getByRole("navigation", {
      name: /Settings sections/i,
    });
    expect(
      nav.querySelector('[aria-current="page"]')?.textContent?.toLowerCase(),
    ).toBe("integrations");
    expect(within(nav).queryByRole("link", { name: "Connections" })).toBeNull();

    await userEvent.click(screen.getByRole("link", { name: /Danger/i }));
    heading("Delete this vault");
  });

  it("opens an item type's file from its row in the file viewer", async () => {
    installItemType(VEHICLE_TYPE);
    renderSettings("/settings/item-types");
    await clickButton("Open vehicle.json");
    expect(screen.queryByRole("button", { name: "YAML" })).toBeNull();
    const files = screen.getByRole("navigation", { name: "Files" });
    // The directory's own document is the page, not a row in this list.
    expect(files.textContent).not.toContain("config.yaml");
    expect(files.textContent).toContain("marketplaces.json");
    expect(
      screen.getByRole("textbox", {
        name: "settings/item-types/installed/vehicle.json",
      }),
    ).toBeTruthy();
    await userEvent.click(sections().getByRole("link", { name: "Item types" }));
    heading("Item types");
  });

  // The nav declares a tab for each; each draws its own page (ADR 0189).
  it("draws the features panel and the integrations panel on their own categories", () => {
    renderSettings("#features");
    expect(screen.getByTestId("features-panel")).toBeTruthy();
    expect(screen.queryByTestId("integrations-panel")).toBeNull();
    cleanup();
    renderSettings("#integrations");
    expect(screen.getByTestId("integrations-panel")).toBeTruthy();
    expect(screen.queryByTestId("features-panel")).toBeNull();
  });

  it("shows the security category with one password form: the unlock methods", () => {
    renderSettings("#security");
    expect(screen.getByTestId("unlock-methods-panel")).toBeTruthy();
    // AGENTS.md: never a second PIN or password form.
    expect(
      screen.queryByRole("heading", { name: "Master password" }),
    ).toBeNull();
    expect(screen.queryByLabelText("New password")).toBeNull();
  });

  it("opens Integrations from the old Connections and Backups paths", () => {
    for (const path of ["/settings/connections", "/settings/backups"]) {
      renderSettings(path);
      expect(screen.getByTestId("integrations-panel")).toBeTruthy();
      expect(
        screen
          .getByRole("link", { name: "Integrations" })
          .getAttribute("aria-current"),
      ).toBe("page");
      expect(screen.queryByText("Appearance")).toBeNull();
      cleanup();
    }
  });

  it("puts every provider on Integrations, with no Connections tab", () => {
    renderSettings("#connectivity");
    expect(screen.getByTestId("integrations-panel")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /^Core/ })).toBeNull();
    // No Endpoints panel — Host/Identity/daemon are not Pages backends.
    expect(screen.queryByRole("heading", { name: "Endpoints" })).toBeNull();
    expect(sections().queryByRole("link", { name: "Endpoints" })).toBeNull();
    // Backups is a built-in function: its history roads act without a page.
    expect(screen.getByRole("region", { name: "Backups" })).toBeTruthy();
    heading("Backups");
    // The switches stay on Features.
    expect(screen.queryByRole("region", { name: "Identity" })).toBeNull();
  });

  it("lands a rail link on its panel on every tab, not only Security", () => {
    const scrollBy = vi.fn();
    vi.stubGlobal("scrollBy", scrollBy);
    const targets = [
      ["/settings", "settings-locking"],
      ["/settings/danger", "settings-delete-vault"],
      ["/settings/danger", "settings-trash"],
    ] as const;
    for (const [index, [path, id]] of targets.entries()) {
      renderSettings(`${path}#${id}`);
      expect(document.getElementById(id)).toBeTruthy();
      expect(scrollBy).toHaveBeenCalledTimes(index + 1);
      cleanup();
    }
  });

  it.each([
    ["destroys the vault only after confirmation", 2],
    ["confirms an empty vault in the same sheet, not an in-place arm", 0],
  ] as const)("%s", async (_, count) => {
    const items = Array.from({ length: count }, (_, i) => ({
      id: `itm_${i + 1}`,
    }));
    const { destroy } = renderSettings("#danger", items);
    const open = async () => {
      await clickButton(/Delete this vault/i);
      return screen.getByRole("dialog", { name: "Delete a vault" });
    };
    let sheet = await open();
    expect(sheet.textContent).toContain(
      `${count} sealed items in this browser`,
    );
    expect(destroy).not.toHaveBeenCalled();
    if (count) {
      await clickButton(/Close/i, sheet);
      expect(destroy).not.toHaveBeenCalled();
      sheet = await open();
    } else {
      expect(
        screen.queryByRole("button", { name: /Delete permanently/i }),
      ).toBeNull();
    }
    await clickButton(/Delete vault/i, sheet);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  const trashed = () => ({
    id: "itm_1",
    name: "Alpha",
    deletedAt: "2026-09-01",
  });

  it("lists the trash and empties it only after arming", async () => {
    const { emptyTrash } = renderSettings("#danger", [
      trashed(),
      { id: "itm_2", name: "Beta", deletedAt: "2026-09-02" },
    ]);
    expect(screen.getByText("Alpha")).toBeTruthy();
    expect(screen.getByText("Beta")).toBeTruthy();
    expect(screen.getByText(/2 items in the trash/)).toBeTruthy();
    await clickButton(/Empty the trash/i);
    expect(screen.getByText(/emptying is unrecoverable/)).toBeTruthy();
    await clickButton(/Cancel/i);
    expect(emptyTrash).not.toHaveBeenCalled();
    await clickButton(/Empty the trash/i);
    await clickButton(/Empty the trash/i);
    expect(emptyTrash).toHaveBeenCalledTimes(1);
  });

  it("restores a single trashed item", async () => {
    const { restoreItem } = renderSettings("#danger", [trashed()]);
    await clickButton("Restore Alpha");
    expect(restoreItem).toHaveBeenCalledWith("itm_1");
  });

  it("purges a single trashed item only after arming", async () => {
    const { purgeItem } = renderSettings("#danger", [trashed()]);
    await clickButton("Delete Alpha permanently");
    expect(purgeItem).not.toHaveBeenCalled();
    await clickButton(PURGE_CONFIRM);
    expect(purgeItem).toHaveBeenCalledWith("itm_1");
  });

  it("draws no trash keys when the trash is empty", () => {
    renderSettings("#danger", [{ id: "itm_1", name: "Alpha" }]);
    expect(screen.getByText("Trash is empty.")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /Empty the trash/i }),
    ).toBeNull();
  });
});
