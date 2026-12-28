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
const create = vi.fn<(password: string) => Promise<void>>();
const offerKey = vi.fn();
const applyDefaults = vi.fn<() => Promise<"applied">>();
const completeSetup = vi.fn();
const reload = vi.fn();

const GOOD = "copper lantern meadow";

function type(password: string, confirm = password): void {
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: password },
  });
  fireEvent.change(screen.getByLabelText("Type it again"), {
    target: { value: confirm },
  });
}

const press = () =>
  fireEvent.click(screen.getByRole("button", { name: "Create my vault" }));

describe("the create form", () => {
  beforeEach(() => {
    create.mockReset().mockResolvedValue(undefined);
    applyDefaults.mockReset().mockResolvedValue("applied");
    completeSetup.mockReset().mockResolvedValue(undefined);
    offerKey.mockReset();
    reload.mockReset();
    Object.assign(createVaultDependencies, { create });
    Object.assign(goToMyVaultDependencies, { reload });
    Object.assign(makeVaultDependencies, {
      applyDefaults,
      completeSetup,
      offerRecoveryKey: offerKey,
      loadSetup: () => null,
    });
    render(
      <CreateVaultForm
        passwordRef={createRef()}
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
        passwordRef={createRef()}
        disabled={false}
        onBusy={vi.fn()}
      />,
    );
    Object.assign(vaultHooksSeams, { useVault });
    const warning = screen.getByText(/won’t keep your vault/);
    expect(
      warning.compareDocumentPosition(screen.getByLabelText("Password")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("makes the vault with the usual features, then offers the recovery key", async () => {
    type(GOOD);
    press();
    await waitFor(() => expect(offerKey).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledExactlyOnceWith(GOOD);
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
    type(GOOD);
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
    type(GOOD);
    press();
    await act(() => vi.advanceTimersByTimeAsync(8000));
    vi.useRealTimers();
    expect(create).toHaveBeenCalledExactlyOnceWith(GOOD);
  });

  it.each([
    ["nothing typed", "", "", "Password", /at least 12 characters/],
    ["a short one", "sunny", "sunny", "Password", /at least 12 characters/],
    [
      "one that is easy to guess",
      "aaaaaaaaaaaaaa",
      "aaaaaaaaaaaaaa",
      "Password",
      /too easy to guess/,
    ],
    ["two that differ", GOOD, `${GOOD}s`, "Type it again", /match|same/i],
  ])(
    "says what is wrong beside the field for %s",
    (_what, password, confirm, field, words) => {
      type(password, confirm);
      press();
      expect(create).not.toHaveBeenCalled();
      const input = screen.getByLabelText(field);
      expect(input.getAttribute("aria-invalid")).toBe("true");
      expect(document.activeElement).toBe(input);
      const said = document.getElementById(
        input.getAttribute("aria-describedby") ?? "",
      );
      expect(said?.textContent).toMatch(words);
    },
  );

  it("keeps what was typed and says why when the vault cannot be made", async () => {
    create.mockRejectedValueOnce(new Error("Storage is full"));
    type(GOOD);
    press();
    await waitFor(() =>
      expect(screen.getAllByText(/Storage is full/).length).toBeGreaterThan(0),
    );
    expect(screen.getByLabelText<HTMLInputElement>("Password").value).toBe(
      GOOD,
    );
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
    type(GOOD);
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
    type(GOOD);
    press();
    fireEvent.click(
      await screen.findByRole("button", { name: "Go to my vault" }),
    );
    expect(screen.getAllByText(/already made a vault/).length).toBeGreaterThan(
      0,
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
    type(GOOD);
    const button = screen.getByRole("button", { name: "Create my vault" });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(offerKey).toHaveBeenCalled());
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("shows both passwords at once, and hides them again", () => {
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(screen.getByLabelText("Password").getAttribute("type")).toBe("text");
    expect(screen.getByLabelText("Type it again").getAttribute("type")).toBe(
      "text",
    );
    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(screen.getByLabelText("Password").getAttribute("type")).toBe(
      "password",
    );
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

const SKIP = "Continue without a backup";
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
        screen.getAllByText(/could not be made just now/).length,
      ).toBeGreaterThan(0),
    );
    expect(shownKey()).toBe("");
    pressKey("Go on");
    pressKey(SKIP);
    expect(recoveryKeyOffered()).toBe(false);
  });
});
