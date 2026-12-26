/**
 * Passkey unlock ceremony + held-PRF activate — kept out of vault/store.ts
 * so the store line budget only falls (ADR 0093).
 */

import { ownBytes } from "@opensesame/os-domain";
import {
  type PasskeyUnlockRecord,
  type VaultHeader,
  WrongPasswordError,
  importVaultKey,
  mintVaultKey,
} from "@opensesame/vault-core";
import type {
  PasskeyCreateHandshake,
  PasskeyCreateOptions,
} from "./protection/adapters/webauthn-prf-ceremony.js";
import { finishPasskeyCreateHandshake } from "./protection/adapters/webauthn-prf-ceremony.js";
import { protectorToUnlockRecord } from "./protection/adapters/webauthn-prf-ops.js";
import { capsuleRecordsFor } from "./protection/unlock-protector-methods.js";
import {
  type PasskeyCeremony,
  createPasskeyUnlockCeremony,
  getPasskeyUnlockCeremony,
  getPasskeyUnlockCeremonyFor,
  unwrapVaultKeyWithPrf,
  wrapVaultKeyWithPrf,
} from "./unlock-methods.js";

/** What a wrong passkey says, and what a held device repeats for a right one. */
const PASSKEY_MISS = "That passkey did not unlock the vault.";

/** Swapped by tests; the browser wiring is the default. */
export const passkeyUnlockSessionSeams = { mintVaultKey };

/** The key minted beside a first-run ceremony: where it is, and how it ended. */
type Mint = {
  /** The raw key once it lands while the seal is still live. */
  raw: Uint8Array | null;
  /** Why the mint failed, when it did. */
  failure: Error | null;
  settled: boolean;
  /** Set once nothing will persist: a late mint is wiped on arrival. */
  abandoned: boolean;
};

export type PasskeyUnlockSessionHost = Readonly<{
  header: () => VaultHeader | null;
  assertNotLockedOut: () => void;
  recordFailedUnlock: () => void;
  stashRaw: (raw: Uint8Array) => void;
  /** `miss` is the text this method gives a wrong secret, for a held device to repeat. */
  afterPrimaryUnwrap: (vaultKey: CryptoKey, miss?: string) => Promise<void>;
}>;

/** Wrap the raw vault key under the PRF output a create ceremony returned. */
export function wrapVaultKeyWithCeremony(
  raw: Uint8Array,
  ceremony: PasskeyCeremony,
): Promise<PasskeyUnlockRecord> {
  return wrapVaultKeyWithPrf(
    raw,
    ceremony.prfOutput,
    ceremony.prfSalt,
    ceremony.credential.rawId,
    ownBytes(ceremony.userId).buffer,
  );
}

/**
 * First-run seal under a passkey PRF wrap — no master password required. A
 * refused or cancelled ceremony persists nothing and zeroes the minted key.
 *
 * The key is minted beside the ceremony so the prompt does not wait on it.
 * Its rejection is observed from the first turn, so a mint that fails while
 * the person is still at the prompt is not an unhandled rejection, and a mint
 * that lands after the seal has failed has its raw key wiped the moment it
 * lands. A cancel never waits for it.
 */
export async function sealNewVaultWithPasskey(
  persist: (
    header: VaultHeader,
    vaultKey: CryptoKey,
    rawVaultKey: Uint8Array,
  ) => Promise<void>,
  signal?: AbortSignal,
  options?: PasskeyCreateOptions,
  createHandshake?: PasskeyCreateHandshake,
): Promise<void> {
  const aborted = () =>
    new DOMException("The operation was aborted.", "AbortError");
  if (signal?.aborted) throw aborted();
  /**
   * The mint's state, read after awaits and written from its own handlers.
   * One object, so nothing here is narrowed to what it was at the start.
   */
  const mint: Mint = {
    raw: null,
    failure: null,
    settled: false,
    abandoned: false,
  };
  const minted = passkeyUnlockSessionSeams.mintVaultKey().then(
    (key) => {
      mint.settled = true;
      if (mint.abandoned) key.rawVaultKey.fill(0);
      else mint.raw = key.rawVaultKey;
      return key;
    },
    (error) => {
      mint.settled = true;
      mint.failure = error instanceof Error ? error : new Error(String(error));
      throw error;
    },
  );
  // A sink from the start: `await minted` below rethrows inside the try, and
  // a ceremony that fails first must not leave the mint's rejection unobserved.
  void minted.catch(() => {});
  try {
    const ceremony = createHandshake
      ? await finishPasskeyCreateHandshake(createHandshake, signal)
      : await createPasskeyUnlockCeremony(undefined, signal, options);
    if (signal?.aborted) throw aborted();
    const { vaultKey, rawVaultKey } = await minted;
    const record = await wrapVaultKeyWithCeremony(rawVaultKey, ceremony);
    const header: VaultHeader = {
      v: 1,
      createdAt: new Date().toISOString(),
      unlocks: { passkey: record },
    };
    await persist(header, vaultKey, rawVaultKey);
  } catch (error) {
    mint.abandoned = true;
    mint.raw?.fill(0);
    // A ceremony can fail before the mint settles. Unless this is a cancel —
    // which must not wait — hear the mint out, so a second failure is not
    // dropped for being the later one.
    const cancelled =
      error instanceof DOMException && error.name === "AbortError";
    if (!mint.settled && !cancelled) await minted.catch(() => {});
    const failure = mint.failure;
    // Both failed. A key that cannot be minted is why no vault can be made
    // here, whatever the ceremony did, so that is the failure to report and
    // the ceremony's own rides as its cause.
    if (failure !== null && failure !== error) {
      throw withCause(
        failure,
        error instanceof Error ? error : new Error(String(error)),
      );
    }
    throw error;
  }
}

/** `error`, carrying `cause` when it had none, so no failure is dropped. */
function withCause(error: Error, cause: Error): Error {
  if ("cause" in error) return error;
  try {
    Object.defineProperty(error, "cause", {
      value: cause,
      configurable: true,
      writable: true,
      enumerable: false,
    });
  } catch {
    // A failure that cannot carry one is reported as it is.
  }
  return error;
}

/**
 * The passkey wraps this vault opens with: the header's own, then any passkey
 * capsule the manifest enrolled beside it (ADR 0152). A capsule has no wrap in
 * `unlocks`, so without this it could be tested but never used to unlock.
 */
export function passkeyUnlockRecords(
  header: VaultHeader,
): PasskeyUnlockRecord[] {
  const own = header.unlocks?.passkey;
  const records: PasskeyUnlockRecord[] = own ? [own] : [];
  for (const record of capsuleRecordsFor(header, "passkey")) {
    if (record.kind !== "webauthn-prf") continue;
    const wrap = protectorToUnlockRecord(record);
    if (!records.some((row) => row.credentialIdB64 === wrap.credentialIdB64)) {
      records.push(wrap);
    }
  }
  return records;
}

export type PasskeyProbe = Readonly<{
  prfOutput: ArrayBuffer;
  /** The credential that actually answered, not the one the header names first. */
  credentialIdB64: string;
}>;

export type PasskeyProbeOptions = Readonly<{
  signal?: AbortSignal | undefined;
  /**
   * Offer only these credentials. A duress trigger bound to one passkey asks
   * for exactly that one: another credential's PRF output cannot carry it.
   */
  onlyCredentialIds?: readonly string[] | undefined;
}>;

export async function probePasskeyCeremony(
  host: PasskeyUnlockSessionHost,
  options: PasskeyProbeOptions = {},
): Promise<PasskeyProbe> {
  host.assertNotLockedOut();
  const header = host.header();
  if (!header) throw new Error("There is no vault on this device yet.");
  const { signal, onlyCredentialIds } = options;
  const all = passkeyUnlockRecords(header);
  const records = onlyCredentialIds
    ? all.filter((row) => onlyCredentialIds.includes(row.credentialIdB64))
    : all;
  const [record] = records;
  if (!record) {
    // A restriction that left nothing to offer guessed nothing, so it does not
    // count against the lockout; a vault with no passkey at all does.
    if (all.length === 0) host.recordFailedUnlock();
    throw new WrongPasswordError(PASSKEY_MISS);
  }
  try {
    if (records.length === 1) {
      return {
        prfOutput: await getPasskeyUnlockCeremony(record, undefined, signal),
        credentialIdB64: record.credentialIdB64,
      };
    }
    const ceremony = await getPasskeyUnlockCeremonyFor(
      records,
      signal ? { signal } : {},
    );
    return {
      prfOutput: ceremony.prfOutput,
      credentialIdB64: ceremony.credentialIdB64,
    };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw error instanceof Error ? error : new Error("Passkey unlock failed.");
  }
}

export async function probePasskeyPrf(
  host: PasskeyUnlockSessionHost,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const probe = await probePasskeyCeremony(host, signal ? { signal } : {});
  return probe.prfOutput;
}

export async function unlockVaultWithHeldPrf(
  host: PasskeyUnlockSessionHost,
  prfOutput: ArrayBuffer,
): Promise<void> {
  host.assertNotLockedOut();
  const header = host.header();
  if (!header) throw new Error("There is no vault on this device yet.");
  let raw: Uint8Array | null = null;
  for (const record of passkeyUnlockRecords(header)) {
    try {
      raw = await unwrapVaultKeyWithPrf(record, prfOutput);
      break;
    } catch (error) {
      if (!(error instanceof WrongPasswordError)) throw error;
    }
  }
  if (!raw) {
    host.recordFailedUnlock();
    throw new WrongPasswordError(PASSKEY_MISS);
  }
  host.stashRaw(raw);
  const vaultKey = await importVaultKey(raw);
  await host.afterPrimaryUnwrap(vaultKey, PASSKEY_MISS);
}

export async function unlockVaultWithPasskey(
  host: PasskeyUnlockSessionHost,
  signal?: AbortSignal,
): Promise<void> {
  const prfOutput = await probePasskeyPrf(host, signal);
  await unlockVaultWithHeldPrf(host, prfOutput);
}
