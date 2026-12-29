import {
  PERSONAL_PROJECT_ID,
  projectSeams,
} from "@opensesame/app-core/lib/projects.js";
import { headerHolding } from "@opensesame/app-core/lib/vault/protection/held-wraps.test-support.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { vaultsSeams } from "@opensesame/app-core/lib/vaults.js";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectInTray } from "../../components/tray.test-support.js";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { VaultsPanel } from "./VaultsPanel.js";

const state = {
  v: 1 as const,
  projects: [
    {
      id: PERSONAL_PROJECT_ID,
      name: "Personal",
      kind: "personal" as const,
      createdAt: "2025-01-01T00:00:00Z",
    },
    {
      id: "prj_work",
      name: "Work",
      kind: "standard" as const,
      createdAt: "2025-01-02T00:00:00Z",
    },
  ],
  activeId: PERSONAL_PROJECT_ID,
};

const switchVault = vi.fn();
const sealNewVault = vi.fn();
const removeVault = vi.fn();

beforeEach(() => {
  vi.spyOn(projectSeams, "projectsState").mockReturnValue(state);
  vi.spyOn(projectSeams, "activeProject").mockReturnValue(state.projects[0]);
  vi.spyOn(vaultHooksSeams, "useVault").mockImplementation(() => ({
    ...vaultStore.getSnapshot(),
    status: "empty",
  }));
  switchVault.mockReset().mockResolvedValue("locked");
  sealNewVault.mockReset().mockResolvedValue(state.projects[1]);
  removeVault.mockReset().mockResolvedValue(undefined);
  vi.spyOn(vaultsSeams, "switchVault").mockImplementation(switchVault);
  vi.spyOn(vaultsSeams, "sealNewVault").mockImplementation(sealNewVault);
  vi.spyOn(vaultsSeams, "removeVault").mockImplementation(removeVault);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

function openCreation(held?: Parameters<typeof headerHolding>[0]) {
  if (held) {
    vi.mocked(vaultHooksSeams.useVault).mockImplementation(() => ({
      ...vaultStore.getSnapshot(),
      status: "unlocked",
      header: headerHolding(held),
    }));
  }
  render(<VaultsPanel />);
  click("Create a new vault");
}

async function createSide(shareKey: boolean) {
  fill("Name", "Side");
  click("Create vault");
  await waitFor(() =>
    expect(sealNewVault).toHaveBeenCalledWith("Side", { shareKey }),
  );
}

describe("Settings → Vaults", () => {
  it("renames the open guest vault and restores its original name", async () => {
    await vaultStore.createGuest();
    try {
      render(<VaultsPanel />);
      click("Rename session for me");
      fill("Local name", " Scratch ");
      click("Save local name");
      fireEvent.click(
        await screen.findByRole("button", { name: "Rename Scratch for me" }),
      );
      fill("Local name", "");
      click("Restore original name");
      expect(
        await screen.findByRole("button", { name: "Rename session for me" }),
      ).toBeTruthy();
    } finally {
      cleanup();
      vaultStore.lock();
    }
  });

  it("lists the vaults and offers delete only where it is safe", () => {
    render(<VaultsPanel />);
    expect(
      screen.getByRole("heading", { name: "Vaults on this device" }),
    ).toBeTruthy();
    expect(button("Delete vault Work")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /Delete vault personal/ }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Delete vault guest/ }),
    ).toBeNull();
  });

  it("asks in a sheet before it deletes, and only then removes", async () => {
    render(<VaultsPanel />);
    click("Delete vault Work");
    expect(removeVault).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Delete a vault" })).toBeTruthy();
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Delete a vault" })).getByRole(
        "button",
        { name: "Close" },
      ),
    );
    expect(screen.queryByRole("dialog")).toBeNull();

    click("Delete vault Work");
    click("Delete vault");
    await waitFor(() => expect(removeVault).toHaveBeenCalledWith("prj_work"));
  });

  it("keeps the creation form off the page until the head's key opens it", () => {
    render(<VaultsPanel />);
    expect(screen.queryByLabelText("Name")).toBeNull();
    const key = button("Create a new vault");
    expect(key.closest(".panel__head")).not.toBeNull();
    fireEvent.click(key);
    expect(
      screen.getByRole("dialog", { name: "Create a new vault" }),
    ).toBeTruthy();
    expect(screen.getByLabelText("Name")).toBeTruthy();
  });

  it("seals a new vault with its own key while nothing is open", async () => {
    openCreation();
    expect(screen.queryByRole("radiogroup", { name: "Key" })).toBeNull();
    await createSide(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    { password: true },
    { pin: true },
    { password: true, passkey: true },
  ])("never shares a typed wrap %j", (held) => {
    openCreation(held);
    expect(screen.queryByRole("radiogroup", { name: "Key" })).toBeNull();
  });
  it("offers to share a passkey-only vault's key", async () => {
    openCreation({ passkey: true });
    expect(
      screen.getByText("with this vault's key, no extra prompt"),
    ).toBeTruthy();
    click("Its own key");
    expect(screen.getByText("with a passkey of its own")).toBeTruthy();
    click("This vault's key");
    await createSide(true);
  });

  it("pressing a row switches, and a failure is said out loud", async () => {
    switchVault.mockRejectedValue(new Error("different key"));
    render(<VaultsPanel />);
    click(/^Work/);
    await waitFor(() => expect(switchVault).toHaveBeenCalledWith("prj_work"));
    expect(
      await screen.findByRole("img", { name: "different key" }),
    ).toBeTruthy();
    await expectInTray("different key");
  });
});
