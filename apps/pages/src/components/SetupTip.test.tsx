/** @vitest-environment jsdom */
import {
  clearLocalBackupTarget,
  writeLocalBackupTarget,
} from "@opensesame/app-core/lib/backup-target-local.js";
import { planWith } from "@opensesame/app-core/lib/capabilities/__tests__/plan-with.js";
import { CAPABILITY_CATALOG } from "@opensesame/app-core/lib/capabilities/catalog.js";
import { activatedGeneration } from "@opensesame/app-core/lib/capabilities/change.js";
import { capabilityPorts } from "@opensesame/app-core/lib/configuration/capabilities-ports.js";
import {
  double,
  installDoublePorts,
} from "@opensesame/app-core/lib/configuration/doubles/test-support.js";
import {
  forgetGuidanceAnswers,
  guidanceSeams,
  loadGuidance,
  setGuidanceMode,
} from "@opensesame/app-core/lib/guidance.js";
import { localNetworkFetchSeams } from "@opensesame/app-core/lib/local-network-fetch.js";
import { setSessionTutorialsPaused } from "@opensesame/app-core/lib/tutorial-queue.js";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { StrictMode } from "react";
import { Link, MemoryRouter, useLocation, useNavigate } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SetupTopic } from "../lib/setup-suggestions.js";
import { vaultHooksSeams } from "../lib/vault/hooks.js";
import { makeAccount } from "../sections/vault/account.test-support.js";
import { VaultSetupTip } from "../sections/vault/VaultSetupTip.js";
import { CommandBar } from "./CommandBar.js";
import { SetupTip } from "./SetupTip.js";
import { SetupTipSession } from "./SetupTipSession.js";

const original = { ...vaultHooksSeams };
installDoublePorts();
const freshVault = () => ({
  tomb: "personal",
  status: "unlocked",
  guest: false,
  decoy: false,
  prefs: {},
  items: [],
});
const vault = freshVault();
const write = vi.fn((value: string) => {
  stored = value;
});
let stored: string | null;
const store = { getSnapshot: () => vault };

beforeEach(() => {
  stored = null;
  vi.spyOn(guidanceSeams, "read").mockImplementation(() => stored);
  vi.spyOn(guidanceSeams, "write").mockImplementation(write);
  Object.assign(vaultHooksSeams, {
    useVault: () => vault,
    useVaultStore: () => store,
    useCopySecret: () => vi.fn(),
  });
  const snapshot = {
    ...double.getSnapshot(),
    generation: activatedGeneration(),
    plan: planWith([]),
  };
  Object.assign(capabilityPorts, {
    CAPABILITY_CATALOG,
    compositionStore: { ...double, getSnapshot: () => snapshot },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearLocalBackupTarget();
  Object.assign(vaultHooksSeams, original);
  Object.assign(vault, freshVault());
  write.mockClear();
  setSessionTutorialsPaused(false);
  vi.unstubAllGlobals();
});

const Route = () => <span>{useLocation().pathname}</span>;

function AccountResult() {
  const navigate = useNavigate();
  return (
    <>
      <Link to="/vault/account" state={{ saved: true }}>
        Save
      </Link>
      <button type="button" onClick={() => navigate(-1)}>
        Back
      </button>
      <VaultSetupTip item={makeAccount({ id: "account" })} />
    </>
  );
}

function scene(...topics: SetupTopic[]) {
  return (
    <StrictMode>
      <MemoryRouter>
        <SetupTipSession>
          <button type="button">Continue</button>
          {topics.map((topic) => (
            <SetupTip key={topic} topic={topic} />
          ))}
          <Route />
        </SetupTipSession>
      </MemoryRouter>
    </StrictMode>
  );
}

describe("quiet setup suggestions", () => {
  it("only treats a fresh save as a backup opportunity, including after reloading history", async () => {
    render(
      <MemoryRouter
        initialEntries={[
          { pathname: "/vault/account/edit", state: { saved: true } },
        ]}
      >
        <SetupTipSession>
          <AccountResult />
        </SetupTipSession>
      </MemoryRouter>,
    );
    expect(screen.queryByRole("link", { name: /back up/ })).toBeNull();
    fireEvent.click(screen.getByText("Save"));
    expect(await screen.findByRole("link", { name: /back up/ })).toBeTruthy();
    fireEvent.click(screen.getByText("Back"));
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: /back up/ })).toBeNull(),
    );
  });

  it("does not present any suggestion while the vault or browser has no usable context", () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    render(scene("checks"));
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("respects a paused backup and retires a tip if a destination appears", () => {
    const view = render(scene("backup"));
    expect(screen.getByRole("link").textContent).toMatch(/back up/);
    act(() =>
      writeLocalBackupTarget({
        kind: "git_remote",
        providerId: "github",
        connectionId: "test",
        integrationId: "test",
        installationId: "",
        owner: "person",
        repo: "history",
        branch: "main",
        enabled: false,
        status: "paused",
        lastCommitSha: null,
        lastSyncedAt: null,
        lastError: null,
        config: null,
        pendingEvents: 0,
      }),
    );
    expect(screen.queryByRole("link")).toBeNull();
    view.unmount();
    render(scene("backup"));
    expect(screen.queryByRole("link")).toBeNull();
    expect(write).not.toHaveBeenCalled();
  });

  it("offers the extension after a successful password copy on an eligible desktop", async () => {
    vi.spyOn(localNetworkFetchSeams, "eligible").mockReturnValue(true);
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Chrome/138.0");
    const item = makeAccount({ name: "Example" });
    const copy = vi
      .fn()
      .mockResolvedValueOnce("unavailable")
      .mockResolvedValue("copied");
    Object.assign(vaultHooksSeams, {
      useVault: () => ({ ...vault, items: [item] }),
      useCopySecret: () => copy,
    });
    render(
      <MemoryRouter>
        <SetupTipSession>
          <CommandBar />
        </SetupTipSession>
      </MemoryRouter>,
    );
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "copy password for Example" } });
    fireEvent.submit(input);
    await screen.findByText("Clipboard unavailable.");
    expect(screen.queryByRole("link")).toBeNull();
    fireEvent.submit(input);
    expect((await screen.findByRole("link")).getAttribute("href")).toBe(
      "/settings/features/autofill",
    );
    expect(write).not.toHaveBeenCalled();
  });

  it("does not advertise pairing on shared deployments or phones", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Chrome/138.0");
    const pairing = vi
      .spyOn(localNetworkFetchSeams, "eligible")
      .mockReturnValue(false);
    const view = render(scene("autofill"));
    expect(screen.queryByRole("link")).toBeNull();
    pairing.mockReturnValue(true);
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Android Chrome/138.0 Mobile",
    );
    view.rerender(scene("autofill"));
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("drops a competing tip, remembers dismissal on this device, and restores keyboard focus", async () => {
    const view = render(scene("checks", "wallet"));
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link").textContent).toMatch(/breach/);
    expect(document.activeElement).toBe(document.body);
    expect(write).not.toHaveBeenCalled();
    const dismiss = screen.getByRole("button", { name: /Don't show/ });
    dismiss.focus();
    fireEvent.click(dismiss);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByText("Continue")),
    );
    expect(screen.queryByRole("link")).toBeNull();
    expect(loadGuidance().recommendations).toEqual(["breach-checks"]);
    view.unmount();
    render(scene("checks"));
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shares pause and restore controls with tours and the recommendation tray", () => {
    setSessionTutorialsPaused(true);
    const view = render(scene("checks"));
    expect(screen.queryByRole("link")).toBeNull();
    act(() => setSessionTutorialsPaused(false));
    fireEvent.click(screen.getByRole("button", { name: /Don't show/ }));
    expect(loadGuidance().recommendations).toEqual(["breach-checks"]);
    view.unmount();
    act(() => forgetGuidanceAnswers());
    render(scene("checks"));
    expect(screen.getByRole("link").textContent).toMatch(/breach/);
    act(() => setGuidanceMode("off"));
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("keeps a dismissed topic quiet all session even if storage fails", async () => {
    write.mockImplementationOnce(() => {
      throw new Error("storage unavailable");
    });
    const view = render(scene("checks"));
    fireEvent.click(screen.getByRole("button", { name: /Don't show/ }));
    await act(async () => view.rerender(scene()));
    view.rerender(scene("checks"));
    expect(screen.queryByRole("link")).toBeNull();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("cannot carry an input suggestion onto another screen", async () => {
    vi.stubGlobal("LanguageModel", {
      availability: async () => "available",
      create: vi.fn(),
    });
    render(
      <MemoryRouter>
        <SetupTipSession>
          <CommandBar />
          <Link to="/vault">Vault</Link>
        </SetupTipSession>
      </MemoryRouter>,
    );
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "How can I organize these?" } });
    fireEvent.submit(input);
    await screen.findByRole("link", { name: /on-device AI/ });
    fireEvent.click(screen.getByText("Vault"));
    expect(screen.queryByRole("link", { name: /on-device AI/ })).toBeNull();
    expect(write).not.toHaveBeenCalled();
  });

  it("limits each unlock to two distinct topics with no writes for ignored suggestions", () => {
    const view = render(scene("checks"));
    expect(screen.getByRole("link")).toBeTruthy();
    view.rerender(scene());
    view.rerender(scene("checks"));
    expect(screen.queryByRole("link")).toBeNull();
    view.rerender(scene("wallet"));
    expect(screen.getByRole("link").textContent).toMatch(/spending/);
    view.rerender(scene("live"));
    expect(screen.queryByRole("link")).toBeNull();
    expect(write).not.toHaveBeenCalled();
  });

  it("opens the relevant settings and retires that suggestion without enabling anything", () => {
    render(scene("contacts"));
    fireEvent.click(screen.getByRole("link"));
    expect(
      screen.getByText("/settings/features/sharing/sharing.trusted-contacts"),
    ).toBeTruthy();
    expect(loadGuidance().recommendations).toEqual(["setup.contacts"]);
    expect(
      capabilityPorts.compositionStore.getSnapshot().plan?.capabilities[
        "sharing.trusted-contacts"
      ]?.approved,
    ).toBe(false);
  });

  it.each([
    { guest: true },
    { decoy: true },
    { status: "locked" },
    { tomb: "" },
  ])("stays quiet with %o", (state) => {
    Object.assign(vault, state);
    render(scene("checks"));
    expect(screen.queryByRole("link")).toBeNull();
    expect(write).not.toHaveBeenCalled();
  });

  it("checks browser support only for eligible offers and counts only visible topics", async () => {
    const availability = vi.fn().mockResolvedValue("unavailable");
    vi.stubGlobal("LanguageModel", { availability, create: vi.fn() });
    setGuidanceMode("off");
    const view = render(scene("assist"));
    expect(availability).not.toHaveBeenCalled();
    act(() => setGuidanceMode("offer"));
    await act(async () => view.rerender(scene("assist")));
    expect(availability).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("link")).toBeNull();
    view.rerender(scene("wallet"));
    expect(screen.getByRole("link")).toBeTruthy();
    view.rerender(scene("checks"));
    expect(screen.getByRole("link")).toBeTruthy();
  });

  it("ignores a model check that finishes after leaving the task", async () => {
    let finish: (value: string) => void = vi.fn();
    const answer = new Promise<string>((resolve) => {
      finish = resolve;
    });
    vi.stubGlobal("LanguageModel", {
      availability: () => answer,
      create: vi.fn(),
    });
    const view = render(scene("assist"));
    view.rerender(scene());
    await act(async () => finish("available"));
    expect(screen.queryByRole("link")).toBeNull();
    view.rerender(scene("wallet"));
    expect(screen.getByRole("link")).toBeTruthy();
    view.rerender(scene("checks"));
    expect(screen.getByRole("link")).toBeTruthy();
  });

  it("offers on-device assistance only on submission and never sends it the input", async () => {
    const create = vi.fn();
    vi.stubGlobal("LanguageModel", {
      availability: async () => "available",
      create,
    });
    render(
      <MemoryRouter>
        <SetupTipSession>
          <CommandBar />
        </SetupTipSession>
      </MemoryRouter>,
    );
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "How can I organize these?" } });
    expect(screen.queryByRole("link")).toBeNull();
    fireEvent.submit(input);
    expect((await screen.findByRole("link")).getAttribute("href")).toBe(
      "/settings/features/ai/support.local-ai",
    );
    const link = screen.getByRole("link");
    link.focus();
    fireEvent.keyDown(link, { key: "Escape", isComposing: true });
    expect(screen.getByRole("link")).toBe(link);
    fireEvent.keyDown(link, { key: "Escape" });
    expect(screen.queryByRole("link")).toBeNull();
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute("value")).toBe("How can I organize these?");
    expect(create).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });
});
