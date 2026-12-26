import { PasswordSealRefused } from "@opensesame/app-core/lib/vault/password-seal-refusal.js";
import type { VaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  type SecondStepId,
  listAvailableUnlockMethods,
  listSecondSteps,
} from "@opensesame/app-core/lib/vault/unlock-methods.js";
import { readPasswordFromTty } from "./tty-password.js";

/**
 * Open the device vault with a passkey when the CLI has a WebAuthn host.
 * A password or PIN must not create, seal, or open one. A legacy header
 * with no passkey is refused; the screen recreates it with a passkey
 * rather than unsealing the old wrap.
 *
 * A primary passkey that parks the key for a second step is not an open
 * vault. The second step has to finish before this returns.
 */
export async function ensureVault(
  store: VaultStore,
  options?: {
    createIfEmpty?: boolean;
    /** Reads a second-step code. The default reads the terminal only. */
    readCode?: (prompt: string) => Promise<string>;
  },
): Promise<void> {
  const readCode = options?.readCode ?? readPasswordFromTty;
  await finishSecondStep(store, readCode);
  if (isOpen(store)) return;
  if (store.getSnapshot().status === "empty") {
    if (!options?.createIfEmpty) {
      throw new Error("There is no vault yet. Create an item with vault new.");
    }
    await store.createWithPasskey();
    await finishSecondStep(store, readCode);
    if (!isOpen(store)) {
      throw new Error("This vault is still waiting for its second step.");
    }
    return;
  }
  const methods = listAvailableUnlockMethods(store.getSnapshot().header);
  if (methods.includes("passkey")) {
    await store.unlockWithPasskey();
    await finishSecondStep(store, readCode);
    if (!isOpen(store)) {
      throw new Error("This vault is still waiting for its second step.");
    }
    return;
  }
  throw new PasswordSealRefused();
}

/** Fully open: the key is live and no second step is still parked. */
function isOpen(store: VaultStore): boolean {
  const snapshot = store.getSnapshot();
  return snapshot.status === "unlocked" && !snapshot.awaitingSecondStep;
}

/**
 * Complete the parked second step. Returning while `awaitingSecondStep` is
 * set would let a later command read the vault on the primary factor alone.
 */
async function finishSecondStep(
  store: VaultStore,
  readCode: (prompt: string) => Promise<string>,
): Promise<void> {
  if (!store.getSnapshot().awaitingSecondStep) return;
  const [step] = listSecondSteps(store.getSnapshot().header);
  if (step === "totp") {
    await store.confirmTotp(await readCode("Authenticator code: "));
  } else if (step === "email" || step === "sms") {
    await confirmSentCode(store, step, readCode);
  } else {
    throw new Error(
      "This vault is waiting for its second step. Finish that step before using it here.",
    );
  }
  if (store.getSnapshot().awaitingSecondStep) {
    throw new Error("This vault is still waiting for its second step.");
  }
}

async function confirmSentCode(
  store: VaultStore,
  step: Extract<SecondStepId, "email" | "sms">,
  readCode: (prompt: string) => Promise<string>,
): Promise<void> {
  await store.requestSecondStepCode(step);
  await store.confirmRemoteCode(await readCode("Verification code: "));
}
