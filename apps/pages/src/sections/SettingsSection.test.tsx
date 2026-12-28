/** @vitest-environment jsdom */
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
import { VEHICLE_TYPE } from "./settings/vehicle-type.test-support.js";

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

function renderSettings(entry = "") {
  const vault = {
    prefs: { ...defaultPrefs },
    items: [],
    folders: [],
    header: { wrap: {}, kdf: { iterations: 600_000 } },
  };
  const store = {
    commitPrefs: vi.fn(async () => undefined),
    writePrefsSource: vi.fn(async () => undefined),
    readPrefsSource: vi.fn(async () => null),
    activeTomb: () => "personal",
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
const clickButton = (name: string | RegExp) =>
  userEvent.click(screen.getByRole("button", { name }));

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
    await userEvent.selectOptions(
      screen.getByLabelText(/Lock after inactivity/i),
      "60",
    );
    await userEvent.selectOptions(
      screen.getByLabelText(/Clear copied secrets after/i),
      "0",
    );
    await userEvent.click(
      screen.getByLabelText(/Lock when this tab goes to the background/i),
    );
    await userEvent.click(
      screen.getByLabelText(/Also sign out of Identity when the vault locks/i),
    );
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
});
