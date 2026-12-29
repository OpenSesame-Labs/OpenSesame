import { loadSession } from "./federation.js";
import { currentSession } from "./identity.js";
import {
  activeProject,
  localProjectName,
  setLocalProjectName,
} from "./projects.js";
import { vaultStore } from "./vault/store.js";

/** Scope local names to the issuer as well as the account. Offline-only
 * vaults without an identity session have one local profile per tomb. */
function aliasOwner(): string {
  const identity = loadSession();
  if (identity)
    return JSON.stringify([
      "federation",
      identity.issuer,
      identity.pairwiseSub,
    ]);
  const session = currentSession();
  return session
    ? JSON.stringify(["identity", session.issuerOrigin, session.principalId])
    : "local";
}

function openTomb(id: string): string | null {
  const snapshot = vaultStore.getSnapshot();
  if (snapshot.status !== "unlocked") return null;
  const displayed = snapshot.decoy ? activeProject().id : snapshot.tomb;
  return displayed === id ? snapshot.tomb : null;
}

export function localVaultName(id: string): string {
  const tomb = openTomb(id);
  return tomb ? localProjectName(tomb, aliasOwner()) : "";
}

export async function renameVaultForMe(
  id: string,
  value: string,
): Promise<void> {
  const tomb = openTomb(id);
  if (!tomb) throw new Error("Open this vault first.");
  const name = value.trim();
  if (name.length > 64) throw new Error("Use at most 64 characters.");
  await setLocalProjectName(tomb, aliasOwner(), name);
}

export function guestVaultLabel(id = vaultStore.getSnapshot().tomb): string {
  return localVaultName(id) || "session";
}
