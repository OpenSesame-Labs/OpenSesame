/**
 * Fork an unlocked vault into the active project tomb (shared device key).
 */

import type { VaultHeader } from "@opensesame/vault-core";
import { isGuestVaultId } from "../guest-vault-id.js";
import { carryProjectsViewInto, projectsState } from "../projects.js";
import { HEADER_PATH, unlockTomb, writePlaintextFile } from "../vfs.js";

type VaultScope = Readonly<{ tomb: string; attempts: string }>;

export async function carryForkUnlockedIntoActiveScope(input: {
  vaultKey: CryptoKey | null;
  header: VaultHeader | null;
  ephemeral: boolean;
  scope: VaultScope;
  sessionRootDigest: () => Promise<string | null>;
  assignScope: (scope: VaultScope) => void;
  assignHeader: (header: VaultHeader) => void;
  assignBody: () => void;
  clearPendingVaultKey: () => void;
  persistPrefs: () => void;
  persist: () => Promise<void>;
  touch: () => void;
  armIdleTimer: () => void;
  emit: () => void;
  nextScope: () => VaultScope;
}): Promise<void> {
  if (!input.vaultKey || !input.header) {
    throw new Error("Unlock the vault before carrying it into a new project.");
  }
  if (input.ephemeral || isGuestVaultId(input.scope.tomb)) {
    throw new Error("A guest vault cannot share its key with another vault.");
  }
  const { unlocks, wrap } = input.header;
  if (!unlocks?.passkey || unlocks.pin || wrap)
    throw new Error("Only a passkey-protected vault can share its key.");
  const { assertCompartmentSwitchAllowed } = await import(
    "../duress/store/compartment-guard.js"
  );
  const nextScope = input.nextScope();
  assertCompartmentSwitchAllowed({
    sourceTomb: input.scope.tomb,
    targetTomb: nextScope.tomb,
    mode: "fork",
    sessionRootDigest: await input.sessionRootDigest(),
    ephemeral: input.ephemeral,
  });
  input.assignScope(nextScope);
  unlockTomb(nextScope.tomb, input.vaultKey);
  const header: VaultHeader = {
    v: 1,
    unlocks: { ...unlocks },
    createdAt: new Date().toISOString(),
  };
  input.assignHeader(header);
  input.assignBody();
  input.clearPendingVaultKey();
  await writePlaintextFile(nextScope.tomb, HEADER_PATH, JSON.stringify(header));
  input.persistPrefs();
  await input.persist();
  await carryProjectsViewInto(nextScope.tomb, projectsState());
  input.touch();
  input.armIdleTimer();
  input.emit();
}
