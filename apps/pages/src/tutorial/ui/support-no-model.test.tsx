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
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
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

function mountWithoutModel(transport: "none" | "on-device", route?: string) {
  mount(fakeAgentAlwaysUnavailable("no_local_model"), transport, null, route);
}

function mountForVault(status: VaultStatus) {
  vi.spyOn(vaultHooksSeams, "useVault").mockImplementation(() => ({
    ...vaultStore.getSnapshot(),
    status,
  }));
  mountWithoutModel("none");
}

async function openWithoutModel(
  transport: "none" | "on-device" = "none",
  route?: string,
) {
  const user = userEvent.setup();
  mountWithoutModel(transport, route);
  const { panel } = await openPanel(user);
  return { user, panel: within(panel) };
}

async function openQuestions(route?: string) {
  const support = await openWithoutModel("none", route);
  await showQuestions(support.user);
  return support;
}

function showPlan(plan: ReturnType<typeof profilePlan>) {
  vi.spyOn(compositionStore, "getSnapshot").mockReturnValue({
    ...INITIAL_SNAPSHOT,
    status: "ready",
    plan,
  });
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
    showPlan(profilePlan("full"));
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
    const { user } = await openQuestions();
    await user.click(await screen.findByRole("button", lockTopic));
    await expectLockHelp();
  });

  it("searches the written help without asking anything", async () => {
    const { user } = await openQuestions();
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
    mountForVault("locked");
    expect(webmcpSupportSeam.openSupport).toBe(unbound);
    cleanup();

    mountForVault("unlocked");
    expect(webmcpSupportSeam.openSupport).not.toBe(unbound);
    webmcpSupportSeam.openSupport("help.lock");
    expect(await screen.findByRole("dialog", { name: "Support" })).toBeTruthy();
    await expectLockHelp();
  });

  it("gives the tools back when the panel unmounts", () => {
    const unbound = webmcpSupportSeam.openSupport;
    mountForVault("unlocked");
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

describe("help questions follow the installed plan", () => {
  const hiddenOnMinimal = {
    duress: "How do I set a duress code?",
    travel: "How do I protect my vaults when I travel?",
    checks: "Which of my passwords are weak or reused?",
    recovery: "Save the recovery codes",
    types: "Install a vault item type",
  };
  let minimal: ReturnType<typeof profilePlan>;
  beforeAll(() => {
    minimal = profilePlan("minimal-local");
  });

  async function titles(route = "/vault") {
    const { panel } = await openQuestions(route);
    const questions = panel.getByRole("region", { name: "Questions" });
    return within(questions)
      .getAllByRole("button")
      .map((button) => button.textContent ?? "");
  }

  it("leaves travel, duress, health, recovery and item types off a minimal vault", async () => {
    showPlan(minimal);
    for (const route of ["/vault", "/settings/danger"]) {
      resetSupport();
      const listed = await titles(route);
      for (const title of Object.values(hiddenOnMinimal)) {
        expect(listed, `${route}: ${title}`).not.toContain(title);
      }
      expect(listed).toContain(lockTopic.name);
      expect(listed).toContain("How do I check my passwords?");
    }
  });

  it("hides the same questions when no plan has resolved", async () => {
    const listed = await titles("/settings/danger");
    for (const title of Object.values(hiddenOnMinimal))
      expect(listed).not.toContain(title);
    expect(listed).toContain(lockTopic.name);
  });

  it.each([
    [
      "lists weak or reused passwords once security checks are approved",
      "vault.security-checks",
      hiddenOnMinimal.checks,
      hiddenOnMinimal.types,
    ],
    [
      "lists item-type install once a record capability is approved",
      "vault.passkey-records",
      hiddenOnMinimal.types,
      hiddenOnMinimal.checks,
    ],
  ] as const)("%s", async (_, id, visible, absent) => {
    const capabilities = { ...minimal.capabilities };
    const state = capabilities[id];
    if (!state) throw new Error(`missing capability ${id}`);
    capabilities[id] = { ...state, approved: true };
    showPlan({ ...minimal, capabilities });
    const listed = await titles();
    expect(listed).toContain(visible);
    expect(listed).not.toContain(absent);
  });

  it("lists recovery codes once this vault has made them", async () => {
    showPlan(minimal);
    const snapshot = vaultStore.getSnapshot();
    const since = "2026-10-08T00:00:00.000Z";
    const header = snapshot.header ?? { v: 1 as const, createdAt: since };
    const recovery = {
      codesWrap: { ivB64: "aXY=", ctB64: "Y3Q=" },
      total: 1,
      since,
    };
    vi.spyOn(vaultStore, "getSnapshot").mockReturnValue({
      ...snapshot,
      header: {
        ...header,
        unlocks: { ...header.unlocks, recovery },
      },
    });
    expect(await titles()).toContain(hiddenOnMinimal.recovery);
  });

  it("lists duress and travel on Security, where those panels are drawn", async () => {
    showPlan(minimal);
    const listed = await titles("/settings/security");
    expect(listed).toContain(hiddenOnMinimal.duress);
    expect(listed).toContain(hiddenOnMinimal.travel);
    expect(listed).not.toContain(hiddenOnMinimal.checks);
  });
});
