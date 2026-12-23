/** @vitest-environment jsdom */
import {
  offerRecoveryKey,
  settleRecoveryOffer,
} from "@opensesame/app-core/lib/vault/pending-import.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  carryFirstVaultWait,
  continueFirstVaultGuide,
  resetFirstVaultHandoff,
  takeFirstVaultGuide,
  takeFirstVaultWait,
  useFirstVaultHandoff,
} from "./first-vault-handoff.js";
import { stubSupportController } from "./support-controller.test-support.js";
import { firstVaultSealingState } from "./ui/SupportGate.js";

afterEach(() => {
  cleanup();
  // Module state is shared across this file's tests; nothing may leak one
  // test's ceremony into the next.
  resetFirstVaultHandoff();
  settleRecoveryOffer();
  vi.restoreAllMocks();
});

function mountShell() {
  const controller = stubSupportController("/vault").support;
  const startGuide = vi.spyOn(controller, "startGuide").mockResolvedValue();
  function Shell() {
    useFirstVaultHandoff(controller);
    return null;
  }
  render(
    <StrictMode>
      <Shell />
    </StrictMode>,
  );
  return startGuide;
}

it("resumes once after StrictMode remounts the shell effects", async () => {
  continueFirstVaultGuide();
  const startGuide = mountShell();
  await waitFor(() => expect(startGuide).toHaveBeenCalledOnce());
  expect(startGuide).toHaveBeenCalledWith(expect.any(String), "authored");
  expect(takeFirstVaultGuide()).toBe(false);
});

it("starts nothing when no walk made the vault", async () => {
  const startGuide = mountShell();
  await act(async () => {});
  expect(startGuide).not.toHaveBeenCalled();
});

it("waits for the recovery key to be answered before it goes on", async () => {
  vi.spyOn(vaultStore, "getSnapshot").mockReturnValue({
    ...vaultStore.getSnapshot(),
    status: "unlocked",
  });
  offerRecoveryKey();
  continueFirstVaultGuide();
  const startGuide = mountShell();
  await act(async () => {});
  expect(startGuide).not.toHaveBeenCalled();
  act(() => settleRecoveryOffer());
  await waitFor(() => expect(startGuide).toHaveBeenCalledOnce());
});

it("carries the wait across the create page being drawn again", () => {
  // The page seals under a new gate; its walk was waiting under the last one.
  expect(firstVaultSealingState(false, null, true)).toBe(false);
  carryFirstVaultWait();
  const sealing = takeFirstVaultWait();
  expect(firstVaultSealingState(sealing, null, false)).toBe(true);
  expect(firstVaultSealingState(sealing, null, true)).toBe(true);
  // Told once, and never to a vault opened long after.
  expect(takeFirstVaultWait()).toBe(false);
  carryFirstVaultWait();
  const later = performance.now() + 61_000;
  vi.spyOn(performance, "now").mockReturnValue(later);
  expect(takeFirstVaultWait()).toBe(false);
});
