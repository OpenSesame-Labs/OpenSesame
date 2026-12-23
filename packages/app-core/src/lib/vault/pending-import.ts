/**
 * The file a person chose at the door to start a vault from (ADR 0188).
 *
 * A device with no vault has nowhere to put what a file holds, and the import
 * pipeline is the `vault.interop-formats` capability's: the door cannot load
 * it, because nothing optional is imported before an approved plan says so
 * (ADR 0130). So the door only holds the `File` — in memory, unread, never
 * written anywhere — while the person seals the vault, and the capability's
 * Import key takes it once the vault is open and reads it with the pipeline
 * every other import uses.
 *
 * A `File` does not survive a reload, and nothing here tries to make it.
 */

import { holdReload } from "../dirty-edit.js";
import { vaultStore } from "./store.js";

/**
 * What the file picker offers, for the door and for the Import key alike: the
 * formats the pipeline reads. A dotenv file is the first of them.
 */
export const IMPORT_ACCEPT =
  ".env,.csv,.json,.1pux,.zip,.kdbx,text/plain,text/csv,application/json";

type Listener = () => void;

export type PendingImportSource = "door" | "launch" | "share";

let held: File | null = null;
let heldSource: PendingImportSource = "door";
const listeners = new Set<Listener>();

function emit(): void {
  for (const listener of listeners) listener();
}

/** Hold `file` for the vault that is about to be sealed. Replaces any held. */
export function holdPendingImport(
  file: File,
  source: PendingImportSource = "door",
): void {
  held = file;
  heldSource = source;
  emit();
}

/** Where the held file came from; launch/share holds survive a locked vault. */
export function pendingImportSource(): PendingImportSource | null {
  return held === null ? null : heldSource;
}

/** Let go of a door-held file when the vault it was for is locked. */
export function discardDoorPendingImport(): void {
  if (held !== null && heldSource === "door") discardPendingImport();
}

/** The held file, left in place: what the seal screen names. */
export function peekPendingImport(): File | null {
  return held;
}

/** Let go of the held file: the person changed their mind. */
export function discardPendingImport(): void {
  if (held === null) return;
  held = null;
  heldSource = "door";
  emit();
}

/** The held file, handed over once: whoever takes it is the one to read it. */
export function takePendingImport(): File | null {
  const taken = held;
  if (taken !== null) discardPendingImport();
  return taken;
}

/** For a React binding: called when a file is held or let go. */
export function subscribePendingImport(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/*
 * The recovery key offered right after a vault is made (ADR 0232).
 *
 * A new vault has one way in. The moment it opens is when a second one costs
 * least, so whoever made it says so here and the shell draws the offer. It is
 * memory only: a reload or a lock withdraws it. The key shown may be on paper
 * by then, so it stays in the vault, and the sealed preference that names it
 * unanswered has the vault-opened recommendation ask again.
 */

let making = false;
let offered = false;
let created = false;
/**
 * An app update reloads the page, and a reload locks the vault. Nobody should
 * be shown a lock over the vault they made a moment ago, so an update waits
 * until this one is locked.
 */
let releaseUpdate: (() => void) | null = null;
const offerListeners = new Set<() => void>();

function setOffered(next: boolean): void {
  if (offered === next) return;
  offered = next;
  emitOffer();
}

function emitOffer(): void {
  for (const listener of [...offerListeners]) listener();
}

/**
 * A vault is being made here and its recovery key will be asked about. Until
 * the returned function is called an app update waits, and so does anything
 * else that wants the first word once the vault opens.
 */
export function beginMakingVault(): () => void {
  making = true;
  const release = holdReload();
  return () => {
    making = false;
    release();
    emitOffer();
  };
}

/** The recovery question is on the screen, or about to be. */
export function recoveryQuestionOpen(): boolean {
  return making || offered;
}

/** A vault was just made on this device and is open. */
export function offerRecoveryKey(): void {
  if (vaultStore.getSnapshot().status !== "unlocked") return;
  created = true;
  releaseUpdate ??= holdReload();
  setOffered(true);
}

export function recoveryKeyOffered(): boolean {
  return offered;
}

/** True from the making of a vault in this page until it is locked. */
export function vaultJustCreated(): boolean {
  return making || created;
}

export function settleRecoveryOffer(): void {
  setOffered(false);
}

export function subscribeRecoveryOffer(listener: () => void): () => void {
  offerListeners.add(listener);
  return () => {
    offerListeners.delete(listener);
  };
}

vaultStore.onLock(() => {
  created = false;
  setOffered(false);
  releaseUpdate?.();
  releaseUpdate = null;
});
