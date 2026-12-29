/** @vitest-environment jsdom */
import { settingsSeams } from "@opensesame/app-core/lib/settings.js";
import { registerOptionalTutorials } from "@opensesame/app-core/tutorial/registry/optional-tutorials.test-support.js";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { MemoryRouter, useLocation } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { stubScreen } from "../lib/use-narrow.test-support.js";
import { vaultHooksSeams } from "../lib/vault/hooks.js";
import { SettingsSection } from "./SettingsSection.js";
import { settingsPageSources } from "./settings/page-tree.js";

const endpoints = { hostApi: "", identityApi: "", daemonApi: "" };
beforeEach(() => {
  const originalHooks = { ...vaultHooksSeams };
  const originalSettings = { ...settingsSeams };
  const revoke = registerOptionalTutorials();
  const vault = {
    prefs: {
      theme: "system",
      autoLockMinutes: 0,
      clipboardClearSeconds: 30,
      lockOnHide: false,
      signOutOnLock: false,
    },
    items: [],
    folders: [],
    header: { wrap: {}, kdf: { iterations: 600_000 } },
  };
  const store = {
    setPrefs: vi.fn(),
    commitPrefs: vi.fn(),
    writePrefsSource: vi.fn(async () => undefined),
    readPrefsSource: vi.fn(async () => null),
    activeTomb: () => "personal",
  };
  Object.assign(vaultHooksSeams, {
    useVault: () => vault,
    useVaultStore: () => store,
  });
  Object.assign(settingsSeams, {
    loadSettings: () => ({ ...endpoints }),
    saveSettings: vi.fn(),
  });
  return () => {
    cleanup();
    revoke();
    vi.unstubAllGlobals();
    Object.assign(vaultHooksSeams, originalHooks);
    Object.assign(settingsSeams, originalSettings);
  };
});

function Where({ visited }: { visited: string[] }) {
  const { key, pathname } = useLocation();
  useEffect(() => {
    visited.push(key);
  }, [key, visited]);
  return <output data-testid="where">{pathname}</output>;
}
function renderAt(route: string, trackLocation = true) {
  const visited: string[] = [];
  render(
    <MemoryRouter initialEntries={[route]}>
      <SettingsSection />
      {trackLocation && <Where visited={visited} />}
    </MemoryRouter>,
  );
  return visited;
}

function renderDocument(route: string) {
  Object.assign(settingsSeams, {
    loadSettings: () => ({
      ...endpoints,
      capabilityConnectors: { encryption: { providerId: "webcrypto" } },
    }),
  });
  renderAt(route, false);
}
const textEditor = () => document.querySelector(".set-raw__stage");
function openFile(page: string, file = "config.yaml") {
  const path =
    file === "config.yaml"
      ? file
      : encodeURIComponent(`settings/${page}/${file}`);
  renderDocument(`/settings${page ? `/${page}` : ""}?file=${path}`);
}
function expectPanel(panel: string) {
  expect(screen.getByTestId(`${panel}-panel`)).toBeTruthy();
  expect(textEditor()).toBeNull();
}

describe("a page's own files", () => {
  it.each([
    "config.yaml",
    "installation-selection.yaml",
    "instance-policy.yaml",
    "effective-plan.yaml",
  ])("draw the Features page, not the text of %s", (file) => {
    openFile("features", file);
    expectPanel("features");
    expect(screen.queryByRole("navigation", { name: "Files" })).toBeNull();
  });
  it("draw the Integrations page for its config.yaml", () => {
    openFile("integrations");
    expectPanel("integrations");
  });
  it("follow an old link to a capability document to where it moved", () => {
    openFile("capabilities", "effective-plan.yaml");
    expectPanel("features");
  });
  it("draw the page for any category's config.yaml", () => {
    for (const [page, name] of [
      ["item-types", "Item types"],
      ["", "Locking"],
    ] as const) {
      openFile(page);
      expect(screen.getByRole("heading", { name })).toBeTruthy();
      expect(textEditor()).toBeNull();
      cleanup();
    }
  });
  it("leave the file viewer to the files a provider keeps for authoring", () => {
    openFile("item-types", "builtin/secret.json");
    expect(screen.getByRole("navigation", { name: "Files" })).toBeTruthy();
    expect(textEditor()).not.toBeNull();
  });
  it("draw Features without an Endpoints panel", () => {
    renderDocument("/settings/features");
    expect(screen.queryByRole("heading", { name: "Endpoints" })).toBeNull();
    expect(screen.queryByLabelText("Connections service")).toBeNull();
    expect(screen.queryByLabelText("Local agent")).toBeNull();
  });
});

describe("a link to the retired Capabilities page", () => {
  it("opens Features, at the section the link named", () => {
    renderDocument("/settings/capabilities#feature-identity");
    expectPanel("features");
    expect(document.getElementById("feature-identity")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Features" });
    expect(link.getAttribute("aria-current")).toBe("page");
  });
  it("opens Integrations for a built-in function's section, under its new anchor", () => {
    renderDocument("/settings/capabilities#feature-backups");
    expectPanel("integrations");
    expect(document.getElementById("integration-backups")).toBeTruthy();
  });
});

const route = "/settings/keybindings";
const path = () => screen.getByTestId("where").textContent;
function expectTab() {
  const nav = screen.getByRole("navigation", { name: /Settings sections/i });
  const names = [...nav.querySelectorAll("a")].map((a) => a.textContent);
  expect(names).toContain("Keybindings");
}
async function expectLoadout(name: string) {
  const tab = await screen.findByRole("tab", { name });
  expect(tab.getAttribute("aria-selected")).toBe("true");
  const heading = name === "Keyboard" ? "Keymap" : name;
  expect(await screen.findByRole("heading", { name: heading })).toBeTruthy();
}

function deepLinks(coarse: boolean) {
  const loadout = coarse ? "Gestures" : "Keyboard";
  const article = coarse ? "its" : "the";
  it(`keeps the tab and ${article} deep link, and opens on the ${loadout} loadout`, async () => {
    stubScreen({ narrow: coarse, coarse });
    renderAt(route);
    expectTab();
    expect(path()).toBe(route);
    await expectLoadout(loadout);
    if (coarse)
      expect(screen.getByRole("tab", { name: "Keyboard" })).toBeTruthy();
  });
  it("sends the legacy #keybindings hash to its tab in one navigation", async () => {
    if (coarse) stubScreen({ narrow: true, coarse });
    const visited = renderAt("/settings#keybindings");
    await waitFor(() => expect(path()).toBe(route));
    expect(visited).toHaveLength(2);
  });
}
describe("Settings > Keybindings on a touch-only device", () => {
  deepLinks(true);
  it("lists the loadouts' panels in the rail's settings tree", () => {
    stubScreen({ narrow: true, coarse: true });
    const tab = settingsPageSources({}).find(
      (entry) => entry.id === "keybindings",
    );
    expect(tab?.sections?.map((section) => section.label)).toEqual([
      "Keymap",
      "Gestures",
      "Macros",
    ]);
  });
});
describe("Settings > Keybindings with a pointer and a keyboard", () => {
  deepLinks(false);
  it("keeps the tab where there is no matchMedia to ask", () => {
    renderAt(route);
    expectTab();
  });
  it("opens the Gestures loadout for a link to its panel", async () => {
    stubScreen({ narrow: false, coarse: false });
    renderAt(`${route}#settings-gestures`);
    await expectLoadout("Gestures");
  });
});
