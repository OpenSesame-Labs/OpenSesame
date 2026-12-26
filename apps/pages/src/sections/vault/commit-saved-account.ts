/**
 * Save an account and record removed passwords. The stored item keeps those
 * secrets until history has accepted them. Only then is the stripped account
 * written. A crash or unload before that write leaves the secrets on the
 * item. History is not attempted when the holding save throws.
 */

import type { RetiredAccountPassword } from "@opensesame/app-core/lib/vault/account-single-password.js";
import { onVaultLock } from "@opensesame/app-core/lib/vault/lock-events.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { type AccountItem, manualPassword } from "@opensesame/vault-core";

function failureText(error: unknown): string {
  return error instanceof Error ? error.message : "Could not save this item.";
}

/**
 * Retire calls that already succeeded for this tomb, so a failed strip is not
 * retired twice in the same unlock. The marker is a digest, not the password.
 * It is scoped to the open tomb and dropped on lock or when the vault
 * switches, so a marker from one vault cannot skip history in another. It is
 * also dropped after the stripped item is written.
 */
const retiredKeys = new Set<string>();
/** Tomb the markers belong to. `""` while locked. A change clears the set. */
let scopedTomb: string | null = null;

function openTombScope(): string {
  const snapshot = vaultStore.getSnapshot();
  return snapshot.status === "unlocked" ? snapshot.tomb : "";
}

function vaultStamp(): string {
  const snapshot = vaultStore.getSnapshot();
  return `${snapshot.status}\0${snapshot.tomb}`;
}

/** Drop markers when the open tomb is no longer the one they were filed under. */
function syncRetiredScope(): string {
  const tomb = openTombScope();
  if (scopedTomb !== null && scopedTomb !== tomb) retiredKeys.clear();
  scopedTomb = tomb;
  return tomb;
}

onVaultLock(() => {
  retiredKeys.clear();
  scopedTomb = "";
});
vaultStore.subscribe(() => {
  syncRetiredScope();
});

/**
 * SHA-256 of the secret. The key keeps the tomb, the account, and the method
 * so two different passwords cannot share a marker. A 32-bit hash could, and
 * the retry would then skip history.
 */
async function passwordMark(password: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(password),
  );
  let hex = "";
  for (const byte of new Uint8Array(digest)) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

async function retirementKey(
  tomb: string,
  accountId: string,
  entry: RetiredAccountPassword,
): Promise<string> {
  const mark = await passwordMark(entry.password);
  return `${tomb}\0${accountId}\0${entry.methodId}\0${mark}`;
}

/** Put archived passwords back on `account`. An empty secret stays off. */
export function restoreRetiredPasswords(
  account: AccountItem,
  retired: readonly RetiredAccountPassword[],
): AccountItem {
  const methods = [...account.methods];
  const ids = new Set(methods.map((method) => method.id));
  for (const entry of retired) {
    if (entry.password === "" || ids.has(entry.methodId)) continue;
    methods.push(
      manualPassword(entry.methodId, entry.password, account.updatedAt),
    );
    ids.add(entry.methodId);
  }
  return { ...account, methods };
}

export async function commitSavedAccount(
  save: (account: AccountItem) => Promise<void>,
  retire: (entries: readonly RetiredAccountPassword[]) => Promise<void>,
  account: AccountItem,
  retired: readonly RetiredAccountPassword[],
): Promise<void> {
  const stamp = vaultStamp();
  const tomb = syncRetiredScope();
  const owed = retired.filter((entry) => entry.password !== "");
  if (owed.length === 0) {
    await save(account);
    return;
  }
  const keyed = await Promise.all(
    owed.map(async (entry) => ({
      entry,
      key: await retirementKey(tomb, account.id, entry),
    })),
  );
  const pending = keyed.filter((row) => !retiredKeys.has(row.key));
  // Durable copy that still holds every removed secret, then history for the
  // ones this tomb has not archived, then the stripped item. A holding write
  // that only restored the pending subset would drop a secret already
  // archived but not yet stripped. Blank secrets are not held or retired.
  // History is not skipped for a pending secret: a partial save (holding
  // copy written, archive not finished) must retire on the retry. A different
  // secret is a different key, so a hash collision cannot skip it.
  if (pending.length > 0) {
    await save(restoreRetiredPasswords(account, owed));
    await retire(pending.map((row) => row.entry));
    for (const row of pending) retiredKeys.add(row.key);
  }
  // The vault can switch while history is writing. Do not strip whatever
  // tomb is open now. Sync first so a switch drops this tomb's markers.
  const stripTomb = syncRetiredScope();
  if (vaultStamp() !== stamp || stripTomb !== tomb) {
    throw new Error("The vault changed before this item could be saved.");
  }
  try {
    await save(account);
  } catch (error) {
    throw new Error(
      `Removed passwords are in history, and they are still on the saved item. ${failureText(error)}`,
    );
  }
  for (const row of keyed) retiredKeys.delete(row.key);
}
