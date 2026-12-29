/** @vitest-environment jsdom */

import { compositionStore } from "@opensesame/app-core/lib/capabilities/store.js";
import { INITIAL_SNAPSHOT } from "@opensesame/app-core/lib/capabilities/store-types.js";
import { clearNotices } from "@opensesame/app-core/lib/notices.js";
import {
  type VaultStatus,
  vaultStore,
} from "@opensesame/app-core/lib/vault/store.js";
import { webmcpSupportSeam } from "@opensesame/app-core/webmcp/tools.js";
import { fakeAgentAlwaysUnavailable } from "@opensesame/support-agent";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { profilePlan } from "../../lib/capabilities/__tests__/vault-profiles.js";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import {
  mount,
  openPanel,
  resetSupport,
  showQuestions,
} from "./support-test-harness.js";

afterEach(() => {
  resetSupport();
  clearNotices();
  vi.restoreAllMocks();
});

function mountWithoutModel(
  transport: "none" | "on-device",
  status?: VaultStatus,
) {
  if (status) {
    vi.spyOn(vaultHooksSeams, "useVault").mockImplementation(() => ({
      ...vaultStore.getSnapshot(),
      status,
    }));
  }
  mount(fakeAgentAlwaysUnavailable("no_local_model"), transport);
}

async function openWithoutModel(transport: "none" | "on-device" = "none") {
  const user = userEvent.setup();
  mountWithoutModel(transport);
  const { panel } = await openPanel(user);
  return { user, panel: within(panel) };
}

async function openQuestions() {
  const { user } = await openWithoutModel();
  await showQuestions(user);
  return user;
}

const searchField = () =>
  screen.findByLabelText<HTMLInputElement>("Search the written help");
const lockTopic = { name: "Where do I lock the vault?" };
const expectLockHelp = async () => {
  expect(
    await screen.findByText(/Select Lock beside your profile/),
  ).toBeTruthy();
};

describe("support ask tab", () => {
  it("shows Search, not Ask, when nothing can answer", async () => {
    await openWithoutModel();
    expect(screen.getByRole("tab", { name: "Search" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Ask" })).toBeNull();
  });

  it("keeps the Ask tab when local AI is approved and the model is not ready", async () => {
    vi.spyOn(compositionStore, "getSnapshot").mockReturnValue({
      ...INITIAL_SNAPSHOT,
      status: "ready",
      plan: profilePlan("full"),
    });
    await openWithoutModel();
    expect(screen.getByRole("tab", { name: "Ask" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Search" })).toBeNull();
    expect(await searchField()).toBeTruthy();
    expect(screen.getByRole("button", { name: "Search" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ask" })).toBeNull();
  });
});

describe("support with nothing to answer", () => {
  it("still opens and helps when nothing can answer", async () => {
    await openQuestions();
    expect(screen.queryByText(/no on-device model/i)).toBeNull();
    expect(screen.getByRole("button", lockTopic)).toBeTruthy();
    expect((await searchField()).disabled).toBe(false);
    expect(screen.getByRole("button", { name: "Search" })).toBeTruthy();
  });

  it("answers an authored topic with no model at all", async () => {
    const user = await openQuestions();
    await user.click(await screen.findByRole("button", lockTopic));
    await expectLockHelp();
  });

  it("searches the written help without asking anything", async () => {
    const user = await openQuestions();
    await user.type(await searchField(), "healthy{Enter}");
    const health = { name: "How do I check my passwords?" };
    expect(document.activeElement).toBe(screen.getByRole("button", health));
    expect(await screen.findByRole("button", health)).toBeTruthy();
    expect(screen.queryByRole("button", lockTopic)).toBeNull();
  });
});

describe("support panel", () => {
  it("binds the WebMCP guidance tools to this panel", async () => {
    const unbound = webmcpSupportSeam.openSupport;
    mountWithoutModel("none", "locked");
    expect(webmcpSupportSeam.openSupport).toBe(unbound);
    cleanup();

    mountWithoutModel("none", "unlocked");
    expect(webmcpSupportSeam.openSupport).not.toBe(unbound);
    webmcpSupportSeam.openSupport("help.lock");
    expect(await screen.findByRole("dialog", { name: "Support" })).toBeTruthy();
    await expectLockHelp();
  });

  it("gives the tools back when the panel unmounts", () => {
    const unbound = webmcpSupportSeam.openSupport;
    mountWithoutModel("none", "unlocked");
    expect(webmcpSupportSeam.openSupport).not.toBe(unbound);
    cleanup();
    expect(webmcpSupportSeam.openSupport).toBe(unbound);
  });
});

it("offers the ten project documents only from unlocked Support", async () => {
  const { user, panel } = await openWithoutModel("on-device");
  const summary = panel.getByText("About this project");
  expect(summary.closest("details")?.open).toBe(false);
  await user.click(summary);
  const links = panel.getAllByRole("link");
  expect(links).toHaveLength(10);
  const project = "https://github.com/OpenSesame-Labs/OpenSesame";
  for (const link of links) {
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    const href = link.getAttribute("href");
    expect(href === project || href?.startsWith(`${project}/`)).toBe(true);
  }
  for (const [name, path] of [
    ["What it is", "blob/main/README.md"],
    ["Changelog", "blob/main/docs/CHANGELOG.md"],
    ["Open a private advisory", "security/advisories/new"],
  ] as const) {
    expect(panel.getByRole("link", { name }).getAttribute("href")).toBe(
      `${project}/${path}`,
    );
  }
});
