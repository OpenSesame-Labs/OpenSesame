/** @vitest-environment jsdom */
// Recovery-key sheet invariants for the passkey create flow (coverage that
// lived in `screens/door/CreateVaultForm.test.tsx` before the door split).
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
} from "./RecoveryKeyOffer.js";
import { vaultHooksSeams } from "../lib/vault/hooks.js";
import { enterGate } from "../tutorial/gate-presence.js";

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
