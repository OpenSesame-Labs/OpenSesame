/** @vitest-environment jsdom */

import { reloadIsHeld } from "@opensesame/app-core/lib/dirty-edit.js";
import { createRef } from "react";
import { MemoryRouter } from "react-router";
import {
  VAULT_ELSEWHERE,
  makeVaultDependencies,
} from "../setup/apply-configuration.js";
import { CreateVaultForm, createVaultDependencies } from "./CreateVaultForm.js";
import "fake-indexeddb/auto";
import {
  offerRecoveryKey,
  recoveryKeyOffered,
  recoveryQuestionOpen,
  settleRecoveryOffer,
} from "@opensesame/app-core/lib/vault/pending-import.js";
import { PrfCeremonyError } from "@opensesame/app-core/lib/vault/protection/adapters/webauthn-prf-output.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  RecoveryKeyOffer,
  recoveryKeyOfferDependencies,
} from "../../components/RecoveryKeyOffer.js";
import { vaultHooksSeams } from "../../lib/vault/hooks.js";
import { enterGate } from "../../tutorial/gate-presence.js";
import { GoToMyVault, goToMyVaultDependencies } from "../unlock/Notes.js";

const original = { ...createVaultDependencies };
const originalMaking = { ...makeVaultDependencies };
const create = vi.fn<(signal: AbortSignal) => Promise<void>>();
const offerKey = vi.fn();
const applyDefaults = vi.fn<() => Promise<"applied">>();
const completeSetup = vi.fn();
const reload = vi.fn();

const press = () =>
  fireEvent.click(screen.getByRole("button", { name: "Create my vault" }));

describe("the create form", () => {
  beforeEach(() => {
    create.mockReset().mockResolvedValue(undefined);
    applyDefaults.mockReset().mockResolvedValue("applied");
    completeSetup.mockReset().mockResolvedValue(undefined);
    offerKey.mockReset();
    reload.mockReset();
    Object.assign(createVaultDependencies, { createWithPasskey: create });
    Object.assign(goToMyVaultDependencies, { reload });
    Object.assign(makeVaultDependencies, {
      applyDefaults,
      completeSetup,
      offerRecoveryKey: offerKey,
      loadSetup: () => null,
    });
    render(
      <CreateVaultForm
        buttonRef={createRef()}
        disabled={false}
        onBusy={vi.fn()}
      />,
    );
  });

  afterEach(() => {
    cleanup();
    Object.assign(createVaultDependencies, original);
    Object.assign(makeVaultDependencies, originalMaking);
  });

  it("warns first when this browser cannot keep a vault", () => {
    expect(screen.queryByText(/won’t keep your vault/)).toBeNull();
    cleanup();
    const { useVault } = vaultHooksSeams;
    const state = { ...vaultStore.getSnapshot(), durable: false };
    Object.assign(vaultHooksSeams, { useVault: () => state });
    render(
      <CreateVaultForm
        buttonRef={createRef()}
        disabled={false}
        onBusy={vi.fn()}
      />,
    );
    Object.assign(vaultHooksSeams, { useVault });
    const warning = screen.getByText(/won’t keep your vault/);
    expect(
      warning.compareDocumentPosition(
        screen.getByRole("button", { name: "Create my vault" }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("makes the vault with the usual features, then offers the recovery key", async () => {
    press();
    await waitFor(() => expect(offerKey).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal));
    expect(applyDefaults).toHaveBeenCalledTimes(1);
    expect(completeSetup).toHaveBeenCalledTimes(1);
  });

  it("keeps the features a person already chose", async () => {
    makeVaultDependencies.loadSetup = () => ({
      completedAt: new Date().toISOString(),
      ways: [],
      service: false,
      skipped: [],
      joined: false,
    });

    press();
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect(applyDefaults).not.toHaveBeenCalled();
  });

  it.each([
    ["cannot be applied", () => Promise.reject(new Error("offline"))],
    ["never finish", () => new Promise<never>(() => {})],
  ])("still makes the vault when the usual features %s", async (_, apply) => {
    applyDefaults.mockImplementationOnce(apply);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    press();
    await act(() => vi.advanceTimersByTimeAsync(8000));
    vi.useRealTimers();
    expect(create).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal));
  });

  it.each(["prf_missing_output", "prf_enabled_without_output"] as const)(
    "guides a retry after %s without completing setup",
    async (code) => {
      create.mockRejectedValueOnce(
        new PrfCeremonyError(code, "Missing WebAuthn PRF result"),
      );
      press();
      await screen.findAllByText(
        /Use your device or hardware key.*Always for this site/,
      );
      expect(document.body.textContent).not.toMatch(/WebAuthn|PRF/);
      expect(completeSetup).not.toHaveBeenCalled();
      expect(offerKey).not.toHaveBeenCalled();
      expect(create).toHaveBeenCalledTimes(1);

      press();
      await waitFor(() => expect(offerKey).toHaveBeenCalledTimes(1));
      expect(create).toHaveBeenCalledTimes(2);
      expect(screen.queryByText(/Use your device or hardware key/)).toBeNull();
    },
  );

  it("has no typed fallback after a cancelled prompt", async () => {
    create.mockRejectedValueOnce(
      new PrfCeremonyError("canceled", "NotAllowedError"),
    );
    press();
    await screen.findAllByText(/Passkey setup was canceled/);
    expect(document.querySelector("form input")).toBeNull();
    expect(offerKey).not.toHaveBeenCalled();
  });
  it("keeps unexpected internal errors off the page and out of notices", async () => {
    create.mockRejectedValueOnce(new Error("IndexedDB transaction failed"));
    press();
    await screen.findAllByText(/Couldn’t create your vault/);
    expect(document.body.textContent).not.toContain("IndexedDB");
  });

  it("says why when the vault cannot be made", async () => {
    create.mockRejectedValueOnce(new Error("Storage is full"));

    press();
    await waitFor(() =>
      expect(screen.getAllByText(/Storage is full/).length).toBeGreaterThan(0),
    );
    expect(document.querySelector("form input")).toBeNull();
    expect(offerKey).not.toHaveBeenCalled();
    const button = screen.getByRole("button", { name: "Create my vault" });
    expect(button.hasAttribute("disabled")).toBe(false);
    // The fields went quiet and lost the caret; it is on the way to try again.
    expect(document.activeElement).toBe(button);
  });

  it("holds an app update until the recovery offer has taken over", async () => {
    let heldAtOffer = false;
    offerKey.mockImplementation(() => {
      heldAtOffer = reloadIsHeld();
    });

    press();
    await waitFor(() => expect(offerKey).toHaveBeenCalled());
    expect(heldAtOffer).toBe(true);
    await waitFor(() => expect(recoveryQuestionOpen()).toBe(false));
  });

  it("points at the vault another tab made", async () => {
    create.mockRejectedValueOnce(
      new Error(
        "A vault already exists in this scope. Unlock it before continuing.",
      ),
    );

    press();
    fireEvent.click(
      await screen.findByRole("button", { name: "Go to my vault" }),
    );
    expect(screen.getAllByText(/already made a vault/).length).toBeGreaterThan(
      0,
    );
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("points there from the passkey device form too", () => {
    cleanup();
    render(<GoToMyVault said={VAULT_ELSEWHERE} />);
    pressKey("Go to my vault");
    expect(reload).toHaveBeenCalledTimes(1);
    cleanup();
    const { container } = render(<GoToMyVault said="That PIN is too short." />);
    expect(container.childElementCount).toBe(0);
  });

  it("makes one vault for two quick presses", async () => {
    const button = screen.getByRole("button", { name: "Create my vault" });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(offerKey).toHaveBeenCalled());
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("never asks for a password or PIN, even before the prompt", () => {
    expect(document.querySelector("form input")).toBeNull();
    expect(screen.queryByText(/password|\bPIN\b/i)).toBeNull();
  });
});

const KEY = "AAAA-BBBB-CCCC-DDDD";
const originalHooks = { ...vaultHooksSeams };
const originalWays = { ...recoveryKeyOfferDependencies };
const snapshot = vaultStore.getSnapshot();
const protection = {
  enrollCandidate: vi.fn(),
  commitEnrollment: vi.fn(),
  removeProtector: vi.fn(),
  listProtectors: vi.fn(),
};
const saveFile = vi.fn<(text: string) => Promise<string>>();
const print = vi.fn();
const noteUnanswered = vi.fn();

const SKIP = "Skip external backup";
const shownKey = () =>
  screen.getByRole("status", { name: "Recovery key" }).textContent;
const pressKey = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

function showOffer() {
  render(<RecoveryKeyOffer />, { wrapper: MemoryRouter });
  act(() => offerRecoveryKey());
}
async function open(): Promise<void> {
  showOffer();
  await waitFor(() => expect(shownKey()).toBe(KEY.replaceAll("-", "")));
}

describe("the recovery key sheet", () => {
  beforeEach(() => {
    vi.spyOn(vaultStore, "getSnapshot").mockReturnValue({
      ...snapshot,
      status: "unlocked",
    });
    let rows = ["password"];
    protection.listProtectors
      .mockReset()
      .mockImplementation(() => rows.map((protectorId) => ({ protectorId })));
    protection.enrollCandidate
      .mockReset()
      .mockResolvedValue({ operationId: "op-1", recoverySecret: KEY });
    protection.commitEnrollment.mockReset().mockImplementation(async () => {
      rows = [...rows, "recovery-1"];
    });
    protection.removeProtector.mockReset().mockResolvedValue(undefined);
    saveFile.mockReset().mockResolvedValue("saved");
    print.mockReset();
    noteUnanswered.mockReset();
    Object.assign(vaultHooksSeams, { useVaultStore: () => ({ protection }) });
    Object.assign(recoveryKeyOfferDependencies, {
      saveFile,
      print,
      noteUnanswered,
      canPrint: () => true,
    });
  });

  afterEach(() => {
    cleanup();
    settleRecoveryOffer();
    vi.restoreAllMocks();
    Object.assign(vaultHooksSeams, originalHooks);
    Object.assign(recoveryKeyOfferDependencies, originalWays);
  });
  it("waits for the unlock screen to go, then reads its title first", async () => {
    const leave = enterGate();
    showOffer();
    expect(screen.queryByRole("dialog")).toBeNull();
    act(leave);
    await screen.findByRole("dialog", { name: "Save your recovery key" });
    expect(document.activeElement?.textContent).toBe("Save your recovery key");
  });
  it("puts the key in the vault before showing it", async () => {
    let land: () => void = () => {};
    protection.commitEnrollment.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        land = resolve;
      }),
    );
    showOffer();
    await waitFor(() =>
      expect(protection.commitEnrollment).toHaveBeenCalledWith("op-1"),
    );
    expect(shownKey()).toBe("");
    await act(async () => land());
    expect(shownKey()).toBe(KEY.replaceAll("-", ""));
  });
  it("keeps the key for I’ve saved it", async () => {
    await open();
    expect(noteUnanswered.mock.calls).toEqual([["recovery-1"]]);
    pressKey("I’ve saved it");
    pressKey(SKIP);
    expect(noteUnanswered).toHaveBeenLastCalledWith(undefined);
    expect(recoveryKeyOffered()).toBe(false);
    expect(protection.removeProtector).not.toHaveBeenCalled();
  });
  it("takes the key out again for Remind me later, having said so", async () => {
    await open();
    expect(screen.getByText(/this key stops working/)).toBeTruthy();
    pressKey("Remind me later");
    await screen.findByText("Back up your vault");
    pressKey(SKIP);
    expect(recoveryKeyOffered()).toBe(false);
    const remove = protection.removeProtector;
    expect(remove).toHaveBeenCalledExactlyOnceWith("recovery-1");
  });
  it("stays when the key could not be taken out", async () => {
    protection.removeProtector.mockRejectedValueOnce(new Error("disk"));
    await open();
    pressKey("Remind me later");
    await waitFor(() =>
      expect(screen.getAllByText(/still opens your vault/).length).toBeTruthy(),
    );
    expect(recoveryKeyOffered()).toBe(true);
  });
  it("does nothing for Escape: a key may already be on paper", async () => {
    await open();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(recoveryKeyOffered()).toBe(true);
    expect(protection.removeProtector).not.toHaveBeenCalled();
  });
  it("prints, and downloads; a cancelled download changes nothing", async () => {
    await open();
    for (const name of ["Print", "Download"]) {
      const key = screen.getByRole("button", { name });
      expect(key.textContent).toBe("");
      expect(key.querySelector("svg")).toBeTruthy();
      expect(key.title).toBe(name);
    }
    pressKey("Print");
    expect(print).toHaveBeenCalledTimes(1);
    saveFile.mockResolvedValueOnce("cancelled");
    pressKey("Download");
    expect(saveFile.mock.calls[0]?.[0]).toContain(KEY);
    expect(recoveryKeyOffered()).toBe(true);
    expect(
      screen.getByRole("button", { name: "Remind me later" }),
    ).toBeTruthy();
  });
  it("lets a person go on when no key can be made", async () => {
    protection.commitEnrollment.mockReset().mockRejectedValue(new Error("no"));
    showOffer();
    await waitFor(() =>
      expect(
        screen.getAllByText(/could not be created/).length,
      ).toBeGreaterThan(0),
    );
    expect(shownKey()).toBe("");
    pressKey("Go on");
    pressKey(SKIP);
    expect(recoveryKeyOffered()).toBe(false);
  });
});
