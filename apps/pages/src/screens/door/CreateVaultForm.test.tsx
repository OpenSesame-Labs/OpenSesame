/** @vitest-environment jsdom */

import {
  anyDirtyEdit,
  reloadIsHeld,
  resetDirtyEdits,
} from "@opensesame/app-core/lib/dirty-edit.js";
import {
  PASSWORD_SEAL_REFUSED_DETAIL,
  PASSWORD_SEAL_REFUSED_SUMMARY,
  PasswordSealRefused,
} from "@opensesame/app-core/lib/vault/password-seal-refusal.js";
import type { PasskeyCreateOptions } from "@opensesame/app-core/lib/vault/protection/adapters/webauthn-prf-ceremony.js";
import { createRef } from "react";
import {
  VAULT_ELSEWHERE,
  makeVaultDependencies,
} from "../setup/apply-configuration.js";
import { CreateVaultForm, createVaultDependencies } from "./CreateVaultForm.js";
import "fake-indexeddb/auto";
import { clearNotices, listNotices } from "@opensesame/app-core/lib/notices.js";
import {
  offerRecoveryKey,
  recoveryKeyOffered,
  recoveryQuestionOpen,
  settleRecoveryOffer,
} from "@opensesame/app-core/lib/vault/pending-import.js";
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
const createWithPasskey =
  vi.fn<
    (
      signal?: AbortSignal,
      options?: PasskeyCreateOptions,
      begun?: { pending: Promise<Credential | null> },
    ) => Promise<void>
  >();
const credentialCreate = vi.fn(() => Promise.resolve(null));

const passkeyHandle = () =>
  expect.objectContaining({ pending: expect.any(Promise) });
const offerKey = vi.fn();
const applyDefaults = vi.fn<() => Promise<"applied">>();
const completeSetup = vi.fn();
const reload = vi.fn();

const press = () =>
  fireEvent.click(screen.getByRole("button", { name: "Create my vault" }));

function renderForm(): void {
  render(
    <CreateVaultForm
      createRef={createRef()}
      disabled={false}
      onBusy={vi.fn()}
    />,
  );
}

describe("the create form", () => {
  beforeEach(() => {
    createWithPasskey.mockReset().mockResolvedValue(undefined);
    credentialCreate
      .mockReset()
      .mockImplementation(() => Promise.resolve(null));
    vi.stubGlobal("PublicKeyCredential", class PublicKeyCredential {});
    Object.defineProperty(globalThis.navigator, "credentials", {
      configurable: true,
      value: { create: credentialCreate },
    });
    applyDefaults.mockReset().mockResolvedValue("applied");
    completeSetup.mockReset().mockResolvedValue(undefined);
    offerKey.mockReset();
    reload.mockReset();
    Object.assign(createVaultDependencies, { createWithPasskey });
    Object.assign(goToMyVaultDependencies, { reload });
    Object.assign(makeVaultDependencies, {
      applyDefaults,
      completeSetup,
      offerRecoveryKey: offerKey,
      loadSetup: () => null,
    });
    renderForm();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    Object.assign(createVaultDependencies, original);
    Object.assign(makeVaultDependencies, originalMaking);
  });

  it("warns first when this browser cannot keep a vault", () => {
    expect(screen.queryByText(/won’t keep your vault/)).toBeNull();
    cleanup();
    const { useVault } = vaultHooksSeams;
    const state = { ...vaultStore.getSnapshot(), durable: false };
    Object.assign(vaultHooksSeams, { useVault: () => state });
    renderForm();
    Object.assign(vaultHooksSeams, { useVault });
    const warning = screen.getByText(/won’t keep your vault/);
    expect(
      warning.compareDocumentPosition(
        screen.getByRole("button", { name: "Create my vault" }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("makes the vault with a passkey, then the usual features and the recovery key", async () => {
    press();
    await waitFor(() => expect(offerKey).toHaveBeenCalledTimes(1));
    expect(createWithPasskey).toHaveBeenCalledExactlyOnceWith(
      expect.any(AbortSignal),
      { attachment: "platform" },
      passkeyHandle(),
    );
    expect(applyDefaults).toHaveBeenCalledTimes(1);
    expect(completeSetup).toHaveBeenCalledTimes(1);
  });

  it("seals with a security key when that choice is selected", async () => {
    fireEvent.click(screen.getByRole("tab", { name: "Security key" }));
    press();
    await waitFor(() => expect(createWithPasskey).toHaveBeenCalled());
    expect(createWithPasskey).toHaveBeenCalledWith(
      expect.any(AbortSignal),
      { attachment: "cross-platform" },
      passkeyHandle(),
    );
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
    await waitFor(() => expect(createWithPasskey).toHaveBeenCalled());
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
    expect(createWithPasskey).toHaveBeenCalledExactlyOnceWith(
      expect.any(AbortSignal),
      { attachment: "platform" },
      passkeyHandle(),
    );
  });

  it("starts credentials.create in the same turn as the press", () => {
    const order: string[] = [];
    credentialCreate.mockImplementation(() => {
      order.push("credentials.create");
      return Promise.resolve(null);
    });
    createWithPasskey.mockImplementation(async () => {
      order.push("createWithPasskey");
      await Promise.resolve();
      order.push("after-await");
    });
    press();
    expect(order[0]).toBe("credentials.create");
    expect(order.indexOf("credentials.create")).toBeLessThan(
      order.indexOf("createWithPasskey"),
    );
  });

  it("says why when the vault cannot be made", async () => {
    clearNotices();
    createWithPasskey.mockRejectedValueOnce(new Error("Storage is full"));
    press();
    await waitFor(() => {
      expect(
        listNotices().find((entry) => entry.id === "create-vault")?.body,
      ).toMatch(/Storage is full/);
    });
    expect(document.querySelector(".door__problem")).toBeNull();
    expect(screen.queryByText("Storage is full")).toBeNull();
    expect(offerKey).not.toHaveBeenCalled();
    const button = screen.getByRole("button", { name: "Create my vault" });
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(button);
  });

  it("puts a password refusal in the tray and not on the form", async () => {
    clearNotices();
    createWithPasskey.mockRejectedValueOnce(new PasswordSealRefused());
    press();
    await waitFor(() => {
      const notice = listNotices().find(
        (entry) => entry.id === "vault:password-seal-refused",
      );
      expect(notice?.body).toBe(PASSWORD_SEAL_REFUSED_SUMMARY);
    });
    expect(screen.queryByText(PASSWORD_SEAL_REFUSED_SUMMARY)).toBeNull();
    expect(screen.queryByText(PASSWORD_SEAL_REFUSED_DETAIL)).toBeNull();
    expect(document.querySelector(".door__problem")).toBeNull();
    expect(
      listNotices().find((entry) => entry.id === "create-vault"),
    ).toBeUndefined();
    expect(offerKey).not.toHaveBeenCalled();
  });

  it("clears the tray failure when the next attempt starts", async () => {
    clearNotices();
    createWithPasskey.mockRejectedValueOnce(new Error("Storage is full"));
    press();
    await waitFor(() => {
      expect(
        listNotices().find((entry) => entry.id === "create-vault")?.body,
      ).toMatch(/Storage is full/);
    });
    let release: () => void = () => {};
    createWithPasskey.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    press();
    await waitFor(() => expect(createWithPasskey).toHaveBeenCalledTimes(2));
    expect(
      listNotices().find((entry) => entry.id === "create-vault"),
    ).toBeUndefined();
    await act(async () => {
      release();
    });
  });

  it("clears a password-seal refusal when the next attempt starts", async () => {
    clearNotices();
    createWithPasskey.mockRejectedValueOnce(new PasswordSealRefused());
    press();
    await waitFor(() => {
      expect(
        listNotices().some(
          (entry) => entry.id === "vault:password-seal-refused",
        ),
      ).toBe(true);
    });
    let release: () => void = () => {};
    createWithPasskey.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    press();
    await waitFor(() => expect(createWithPasskey).toHaveBeenCalledTimes(2));
    expect(
      listNotices().find((entry) => entry.id === "vault:password-seal-refused"),
    ).toBeUndefined();
    expect(
      listNotices().find((entry) => entry.id === "create-vault"),
    ).toBeUndefined();
    await act(async () => {
      release();
    });
    await waitFor(() => expect(offerKey).toHaveBeenCalledTimes(1));
    expect(
      listNotices().find((entry) => entry.id === "vault:password-seal-refused"),
    ).toBeUndefined();
  });

  it("clears the tray failure when the next attempt refuses a password seal", async () => {
    clearNotices();
    createWithPasskey.mockRejectedValueOnce(new Error("Storage is full"));
    press();
    await waitFor(() => {
      expect(listNotices().some((entry) => entry.id === "create-vault")).toBe(
        true,
      );
    });
    createWithPasskey.mockRejectedValueOnce(new PasswordSealRefused());
    press();
    await waitFor(() => {
      expect(
        listNotices().find(
          (entry) => entry.id === "vault:password-seal-refused",
        )?.body,
      ).toBe(PASSWORD_SEAL_REFUSED_SUMMARY);
    });
    expect(
      listNotices().find((entry) => entry.id === "create-vault"),
    ).toBeUndefined();
    expect(offerKey).not.toHaveBeenCalled();
  });

  it("holds an app update before the passkey ceremony starts", async () => {
    resetDirtyEdits();
    let heldAtCreate = false;
    createWithPasskey.mockImplementationOnce(() => {
      heldAtCreate = anyDirtyEdit();
      return Promise.resolve();
    });
    press();
    await waitFor(() => expect(createWithPasskey).toHaveBeenCalled());
    expect(heldAtCreate).toBe(true);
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
    clearNotices();
    createWithPasskey.mockRejectedValueOnce(
      new Error(
        "A vault already exists in this scope. Unlock it before continuing.",
      ),
    );
    press();
    await waitFor(() => {
      expect(
        listNotices().find((entry) => entry.id === "create-vault")?.body,
      ).toBe(VAULT_ELSEWHERE);
    });
    expect(screen.queryByText(VAULT_ELSEWHERE)).toBeNull();
    expect(document.querySelector(".door__problem")).toBeNull();
    fireEvent.click(
      await screen.findByRole("button", { name: "Go to my vault" }),
    );
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("points there from the passkey and PIN form too", () => {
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
    expect(createWithPasskey).toHaveBeenCalledTimes(1);
  });

  it("cancels an in-flight ceremony when the authenticator kind changes", async () => {
    let captured: AbortSignal | undefined;
    createWithPasskey.mockImplementation((signal) => {
      captured = signal;
      return new Promise((_, reject) => {
        signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    });
    clearNotices();
    fireEvent.click(screen.getByRole("button", { name: "Create my vault" }));
    await waitFor(() => expect(createWithPasskey).toHaveBeenCalled());
    expect(captured?.aborted).toBe(false);
    fireEvent.click(screen.getByRole("tab", { name: "Security key" }));
    await waitFor(() => expect(captured?.aborted).toBe(true));
    expect(document.querySelector(".door__problem")).toBeNull();
    expect(
      listNotices().find((entry) => entry.id === "create-vault"),
    ).toBeUndefined();
    expect(screen.queryByText(/aborted/i)).toBeNull();
    createWithPasskey.mockResolvedValue(undefined);
    const retry = await screen.findByRole("button", {
      name: "Create my vault",
    });
    fireEvent.click(retry);
    await waitFor(() => expect(createWithPasskey).toHaveBeenCalledTimes(2));
  });

  it("offers recovery when a kind switch loses to a create that already fulfilled", async () => {
    let fulfill: (() => void) | undefined;
    createWithPasskey.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          fulfill = resolve;
        }),
    );
    resetDirtyEdits();
    press();
    await waitFor(() => expect(createWithPasskey).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("tab", { name: "Security key" }));
    await act(async () => {
      fulfill?.();
      await Promise.resolve();
    });
    // Fulfillment means the seal committed. The recovery offer still runs,
    // and the form is not left busy over an idle door.
    await waitFor(() => expect(offerKey).toHaveBeenCalledTimes(1));
    const retry = await screen.findByRole("button", {
      name: "Create my vault",
    });
    expect(retry.getAttribute("aria-busy")).not.toBe("true");
    expect(reloadIsHeld()).toBe(false);
    createWithPasskey.mockResolvedValue(undefined);
    fireEvent.click(retry);
    await waitFor(() => expect(createWithPasskey).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(offerKey).toHaveBeenCalledTimes(2));
  });

  it("keeps the create-page walk on the passkey choices and the button", () => {
    expect(
      screen
        .getByRole("tab", { name: "This device" })
        .getAttribute("data-guide-targets"),
    ).toContain("unlock.create-password");
    expect(
      screen
        .getByRole("tab", { name: "Security key" })
        .getAttribute("data-guide-targets"),
    ).toContain("unlock.create-confirm");
    expect(
      screen
        .getByRole("button", { name: "Create my vault" })
        .getAttribute("data-guide-targets"),
    ).toContain("unlock.create");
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

const shownKey = () =>
  screen.getByRole("status", { name: "Recovery key" }).textContent;
const pressKey = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

async function open(): Promise<void> {
  render(<RecoveryKeyOffer />);
  act(() => offerRecoveryKey());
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
    render(<RecoveryKeyOffer />);
    act(() => offerRecoveryKey());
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
    render(<RecoveryKeyOffer />);
    act(() => offerRecoveryKey());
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
    expect(noteUnanswered).toHaveBeenLastCalledWith(undefined);
    expect(recoveryKeyOffered()).toBe(false);
    expect(protection.removeProtector).not.toHaveBeenCalled();
  });

  it("takes the key out again for Remind me later, having said so", async () => {
    await open();
    expect(screen.getByText(/this key stops working/)).toBeTruthy();
    pressKey("Remind me later");
    await waitFor(() => expect(recoveryKeyOffered()).toBe(false));
    expect(protection.removeProtector).toHaveBeenCalledExactlyOnceWith(
      "recovery-1",
    );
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
    render(<RecoveryKeyOffer />);
    act(() => offerRecoveryKey());
    await waitFor(() =>
      expect(
        screen.getAllByText(/could not be made just now/).length,
      ).toBeGreaterThan(0),
    );
    expect(shownKey()).toBe("");
    pressKey("Go on");
    expect(recoveryKeyOffered()).toBe(false);
  });
});
