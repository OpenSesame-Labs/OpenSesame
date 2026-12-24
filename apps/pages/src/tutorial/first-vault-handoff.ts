import { isCreatableItemKind } from "@opensesame/app-core/lib/item-kinds.js";
import {
  recoveryQuestionOpen,
  subscribeRecoveryOffer,
} from "@opensesame/app-core/lib/vault/pending-import.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  FIRST_VAULT_PACK_GUIDE,
  FIRST_VAULT_SHELL_GUIDE,
} from "@opensesame/app-core/tutorial/registry/first-vault-guide.js";
import { useEffect } from "react";
import type { SupportController } from "./session.js";

/** In-memory handoff from the create page's walk to the newly opened vault. */
let pending = false;
const listeners = new Set<() => void>();

/**
 * When a gate went away with the walk waiting for the vault to be made. The
 * create page is drawn again while it seals, under a new gate, and the walk
 * that was waiting is lost with the old one unless the new one is told.
 */
let carriedAt = Number.NEGATIVE_INFINITY;
/** As long as the walk itself waits for the vault to open. */
const CARRY_MS = 60_000;

export function carryFirstVaultWait(): void {
  carriedAt = performance.now();
}

/** Whether the gate before this one was waiting. Asked once. */
export function takeFirstVaultWait(): boolean {
  const waiting = performance.now() - carriedAt < CARRY_MS;
  carriedAt = Number.NEGATIVE_INFINITY;
  return waiting;
}

export function continueFirstVaultGuide(): void {
  pending = true;
  for (const listener of [...listeners]) listener();
}

/** Drops the owed continuation. Lock and tests call this. */
export function resetFirstVaultHandoff(): void {
  pending = false;
  carriedAt = Number.NEGATIVE_INFINITY;
}

/**
 * True once, and only when nothing else is asking: the recovery key is the
 * first question a new vault puts (ADR 0232), and a card over that sheet would
 * talk about controls nobody can reach.
 */
export function takeFirstVaultGuide(): boolean {
  if (!pending || recoveryQuestionOpen()) return false;
  pending = false;
  return true;
}

export function useFirstVaultHandoff(controller: SupportController): void {
  useEffect(() => {
    let active = true;
    // A vault that locks again before the continuation ran owes nothing: the
    // first-vault walk restarts from the gate the next time around.
    const stopLock = vaultStore.onLock(resetFirstVaultHandoff);
    const resume = () => {
      queueMicrotask(() => {
        if (!active || !takeFirstVaultGuide()) return;
        void controller
          .startGuide(
            isCreatableItemKind("account")
              ? FIRST_VAULT_SHELL_GUIDE
              : FIRST_VAULT_PACK_GUIDE,
            "authored",
          )
          // The controller surfaces a failed guide through its own snapshot,
          // so a rejecting start must not escape as an unhandled rejection.
          .catch(() => {});
      });
    };
    listeners.add(resume);
    const stopOffer = subscribeRecoveryOffer(resume);
    resume();
    return () => {
      active = false;
      listeners.delete(resume);
      stopOffer();
      stopLock();
    };
  }, [controller]);
}
