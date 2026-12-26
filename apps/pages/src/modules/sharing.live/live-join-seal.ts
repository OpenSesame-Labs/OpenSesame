import { cleanText } from "@opensesame/app-core/lib/live/messages.js";
import { reportLiveOutcome } from "@opensesame/app-core/lib/live/outcome-notices.js";
import type { VaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { useEffect, useRef } from "react";
import { joinDraft } from "./live-hooks.js";
import type { AskFields, VaultStatus } from "./live-join-owner-proof.js";
import { directoryOwner, readDirectoryOwner } from "./live-join-owner-proof.js";
import {
  MISSING_OWNER,
  foreignRecoveryLatch,
  forgetRecoveryOwed,
  recoveryDebtText,
  recoveryOwed,
  rememberRecoveryOwed,
  sealFailureWords,
} from "./live-join-recovery-debt.js";
import {
  LiveJoinRecoveryOfferError,
  sealJoinerVault,
} from "./live-join-vault-seal.js";

/**
 * The joiner's own-vault seal. Success is the only path that clears a
 * latch's words; a passkey cancel is not a recovery debt, and an offer
 * throw is stored under the tomb that failed the offer.
 */
export function useSealOwnVault(args: {
  store: VaultStore;
  vaultStatus: VaultStatus;
  passkeyOk: boolean;
  fields: AskFields;
  setFailed: (next: string) => void;
  setSealBusy: (next: boolean) => void;
  setSealBlocked: (next: boolean) => void;
  bumpSealGeneration: () => void;
}) {
  const {
    store,
    vaultStatus,
    passkeyOk,
    fields,
    setFailed,
    setSealBusy,
    setSealBlocked,
    bumpSealGeneration,
  } = args;
  const sealAbort = useRef<AbortController | null>(null);
  const sealInFlight = useRef(false);
  useEffect(
    () => () => {
      sealAbort.current?.abort();
    },
    [],
  );

  async function sealOwnVault(): Promise<void> {
    if (sealInFlight.current) return;
    if (vaultStatus !== "unlocked" && !passkeyOk) {
      setFailed("This browser cannot create a passkey vault.");
      return;
    }
    const cleaned = cleanText(fields.name);
    if (cleaned.length === 0) {
      setFailed("Enter your name before creating a vault.");
      return;
    }
    sealInFlight.current = true;
    sealAbort.current?.abort();
    const controller = new AbortController();
    sealAbort.current = controller;
    setSealBusy(true);
    const tombBeforeSeal = store.activeTomb();
    const latchOfferFailure = (error: unknown, words: string) => {
      const tomb = store.activeTomb();
      // Bind before the words land so a tomb change cannot read them as its own.
      joinDraft.recoveryTomb = tomb;
      setSealBlocked(true);
      reportLiveOutcome("Live session", words);
      setFailed(words);
      // A passkey cancel or a rollback is not a recovery debt. Reloading
      // that sentence blocks Join on "Offer recovery key" for a prior vault
      // that already has an owner. Only the offer throw is stored, and only
      // under the tomb that failed the offer.
      if (error instanceof LiveJoinRecoveryOfferError) {
        rememberRecoveryOwed(tomb, words);
      }
    };
    // Passkey create and cancel land here, including a rollback onto a prior
    // tomb. A passkey failure is not a new debt. It also must not erase a
    // debt a prior offer already stored: forgetting both tombs and clearing
    // the latch when an owner is still in the directory lets Join proceed
    // with the key unoffered. An owner with no such debt keeps the passkey
    // sentence without a recovery latch. No owner is the missing-owner hold.
    const notePasskeySealFailure = async (words: string, aborted: boolean) => {
      const tombNow = store.activeTomb();
      const owedNow = recoveryDebtText(tombNow);
      const owedBefore =
        tombBeforeSeal === tombNow ? null : recoveryDebtText(tombBeforeSeal);
      if (!owedBefore) forgetRecoveryOwed(tombBeforeSeal);
      if (!owedNow) forgetRecoveryOwed(tombNow);
      if (owedNow) {
        joinDraft.recoveryTomb = tombNow;
        setSealBlocked(true);
        setFailed(owedNow);
        rememberRecoveryOwed(tombNow, owedNow);
        return;
      }
      // The active tomb does not owe. Leave the other tomb's session debt.
      // The sheet now describes this passkey attempt, not that vault.
      if (foreignRecoveryLatch(tombNow)) joinDraft.recoveryTomb = "";
      const read = await readDirectoryOwner(tombNow);
      if (aborted) {
        // The form closed. No owner keeps the missing-owner hold without a
        // new sentence. An owner on the vault we returned to is not that
        // hold and is not a recovery debt.
        setSealBlocked(!read.owned);
        if (joinDraft.recoveryTomb === tombNow) joinDraft.recoveryTomb = "";
        return;
      }
      if (read.owned) {
        setSealBlocked(false);
        if (joinDraft.recoveryTomb === tombNow) joinDraft.recoveryTomb = "";
        reportLiveOutcome("Live session", words);
        setFailed(words);
        return;
      }
      setSealBlocked(true);
      if (joinDraft.recoveryTomb === tombNow) joinDraft.recoveryTomb = "";
      reportLiveOutcome("Live session", MISSING_OWNER);
      setFailed(MISSING_OWNER);
    };
    // Success is the only path that clears a latch's words. recoveryOwed()
    // is false for a missing-owner hold, and blanking that sentence here
    // makes the abort catch see no debt once ensureOwnerPerson has landed.
    const heldLatch = joinDraft.sealBlocked;
    if (!heldLatch) setFailed("");
    try {
      // An open vault that already has an owner is sealed. One that does not
      // (a failed seal whose rollback did not finish) can still record the owner.
      // A raised latch on an owned vault means the recovery offer after that
      // repair threw, so the seal runs again and the sheet is not skipped.
      if (
        vaultStatus === "unlocked" &&
        (await directoryOwner(store.activeTomb())) &&
        !joinDraft.sealBlocked
      ) {
        setSealBlocked(false);
        bumpSealGeneration();
        return;
      }
      await sealJoinerVault({
        store,
        vaultStatus,
        cleanedName: cleaned,
        signal: controller.signal,
      });
      // The offer returned. Both tombs: a seal can switch the active one,
      // and the debt was stored under whichever tomb the failure landed on.
      // Success is the path that finishes the offer, so those debts clear.
      forgetRecoveryOwed(tombBeforeSeal);
      forgetRecoveryOwed(store.activeTomb());
      if (
        joinDraft.recoveryTomb.length === 0 ||
        joinDraft.recoveryTomb === tombBeforeSeal ||
        joinDraft.recoveryTomb === store.activeTomb()
      ) {
        joinDraft.recoveryTomb = "";
      }
      setSealBlocked(false);
      setFailed("");
      bumpSealGeneration();
    } catch (error) {
      const words = sealFailureWords(error);
      // Closing the form while a recovery debt is already on the sheet
      // keeps that debt. The debt is the tomb it was stored for, not every
      // vault this tab has open. A passkey cancel is not that sheet.
      if (
        controller.signal.aborted &&
        (recoveryOwed(tombBeforeSeal) || recoveryOwed(store.activeTomb()))
      ) {
        return;
      }
      if (!(error instanceof LiveJoinRecoveryOfferError)) {
        await notePasskeySealFailure(words, controller.signal.aborted);
        return;
      }
      // The offer threw after an owner existed. An unlocked repair writes
      // the owner and then offers the key. A locked-device seal can throw
      // from the offer after an empty-device seal. The directory can look
      // owned while the vault is still locked or empty. That is not
      // success: clearing failed and bumping the seal generation would
      // open Join and skip the sheet.
      if (controller.signal.aborted) {
        // A missing-owner hold is not that debt until this attempt writes
        // an owner. Once an owner has landed and the offer left words,
        // those words are the debt, including the first seal, which held
        // no latch. No owner keeps the hold without replacing its sentence.
        // A thrown directory read is not "no owner": returning here without
        // the offer words would let the next successful read open Join.
        const read = await readDirectoryOwner(store.activeTomb());
        if ((read.owned || read.readFailed) && words.length > 0) {
          latchOfferFailure(error, words);
          return;
        }
        setSealBlocked(!read.owned);
        return;
      }
      latchOfferFailure(error, words);
    } finally {
      sealInFlight.current = false;
      if (sealAbort.current === controller) {
        sealAbort.current = null;
        setSealBusy(false);
      }
    }
  }

  return { sealOwnVault, sealInFlight };
}
