import { normalizeInviteCode } from "@opensesame/app-core/lib/join/invite.js";
import {
  type LiveLink,
  parseLiveLink,
} from "@opensesame/app-core/lib/live/link.js";
import { cleanText } from "@opensesame/app-core/lib/live/messages.js";
import { reportLiveOutcome } from "@opensesame/app-core/lib/live/outcome-notices.js";
import { linkRoutes } from "@opensesame/app-core/lib/live/routes.js";
import { joinLive } from "@opensesame/app-core/lib/live/session.js";
import { readLocalDirectory } from "@opensesame/app-core/lib/local-directory.js";
import {
  recoveryKeyOffered,
  subscribeRecoveryOffer,
} from "@opensesame/app-core/lib/vault/pending-import.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { checkWebauthnHost } from "@opensesame/app-core/lib/vault/unlock-methods.js";
import { sessionStore } from "@opensesame/app-core/ports.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { useVaultStore } from "../../lib/vault/hooks.js";
import { usePasskeyRoad } from "../../screens/unlock/use-passkey-road.js";
import { requestVaultEntry } from "./live-entry.js";
import {
  draftStillOpen,
  joinDraft,
  liveUiSeams,
  useDraftField,
} from "./live-hooks.js";
import { liveTrustRefusal } from "./live-join-trust.js";
import {
  LiveJoinRecoveryOfferError,
  sealJoinerVault,
} from "./live-join-vault-seal.js";

/**
 * What the joiner typed. A passkey seals the vault, so these fields have no
 * password and no confirmation.
 */
type AskFields = {
  pasted: string;
  code: string;
  name: string;
  note: string;
  peerTrust: string;
  useRoutes: boolean;
};

/** The in-memory join draft, with device-sealing fields kept only in this mount. */
function useAskDraft() {
  const [pasted, setPasted] = useDraftField("pasted");
  const [code, setCode] = useDraftField("code");
  const [name, setName] = useDraftField("name");
  const [note, setNote] = useDraftField("note");
  const [peerTrust, setPeerTrust] = useDraftField("peerTrust");
  const [busy, setBusy] = useState(false);
  const [sealBusy, setSealBusy] = useState(false);
  const [failed, setFailed] = useDraftField("failed");
  const [alarm, setAlarm] = useDraftField("alarm");
  const [sealBlocked, setSealBlockedState] = useState(joinDraft.sealBlocked);
  const setSealBlocked = useCallback((next: boolean) => {
    joinDraft.sealBlocked = next;
    setSealBlockedState(next);
  }, []);
  const [useRoutes, setRoutesState] = useState(joinDraft.useRoutes);
  const setUseRoutes = (next: boolean) => {
    joinDraft.useRoutes = next;
    setRoutesState(next);
  };
  // A seal failure is not an ask the person can edit away. Clearing `failed`
  // is not recovery. A later successful seal lifts the hold. An owner on
  // the open vault lifts only the missing-owner hold, not a recovery latch.
  const clearAskError = () => {
    if (joinDraft.sealBlocked) return;
    setFailed("");
  };
  const fields: AskFields = {
    pasted,
    code,
    name,
    note,
    peerTrust,
    useRoutes,
  };
  return {
    fields,
    set: {
      setPasted: (next: string) => {
        setPasted(next);
        clearAskError();
      },
      setCode: (next: string) => {
        setCode(next);
        clearAskError();
      },
      setName: (next: string) => {
        setName(next);
        clearAskError();
      },
      setNote: (next: string) => {
        setNote(next);
        clearAskError();
      },
      setPeerTrust: (next: string) => {
        setPeerTrust(next);
        setAlarm("");
        clearAskError();
      },
      setUseRoutes,
    },
    busy,
    sealBusy,
    failed,
    alarm,
    sealBlocked,
    setBusy,
    setSealBusy,
    setFailed,
    setAlarm,
    setSealBlocked,
  };
}

export type VaultStatus = "empty" | "locked" | "unlocked";

/** True when this tomb has a person who is an organization owner. */
function directoryHasOwner(directory: {
  entries: readonly { id: string; kind: string }[];
  memberships: readonly { principalId: string; role: string }[];
}): boolean {
  return directory.entries.some(
    (entry) =>
      entry.kind === "person" &&
      directory.memberships.some(
        (row) => row.principalId === entry.id && row.role === "owner",
      ),
  );
}

/**
 * An unlocked tomb with no owner is not ready to join. The latch that
 * remembers a failed seal is in memory only, so a reload has to read this
 * again.
 */
export const MISSING_OWNER =
  "This vault has no owner. Create it with a passkey before joining.";

/**
 * The recovery sheet is still owed for this tomb. An owner in the directory
 * is not that offer. A missing-owner sentence, or no words at all, is not
 * either. The join-draft matrix uses the same split: an owner lifts a
 * missing-owner hold, and a blank failure is not a debt.
 *
 * The draft holds one sentence for the tab. `recoveryTomb` is the vault
 * that sentence was stored for. A later `activeTomb` does not inherit it.
 * An empty `recoveryTomb` has not been bound yet; the tomb asking binds it.
 */
function recoveryOwed(tomb: string): boolean {
  if (
    tomb.length === 0 ||
    !joinDraft.sealBlocked ||
    joinDraft.failed.length === 0 ||
    joinDraft.failed === MISSING_OWNER
  ) {
    return false;
  }
  if (joinDraft.recoveryTomb.length === 0) return true;
  return joinDraft.recoveryTomb === tomb;
}

/** This draft sentence belongs to a different tomb than the one asking. */
function foreignRecoveryLatch(tomb: string): boolean {
  return joinDraft.recoveryTomb.length > 0 && joinDraft.recoveryTomb !== tomb;
}

/**
 * No owner, or a directory read that threw. The only latch this holds is
 * the missing-owner one. An arbitrary `joinDraft.failed` sentence is not a
 * recovery debt and must not be bound to this tomb: a binding is what
 * `recoveryDebtText` later persists as `recoveryOwed`, turning a passkey
 * cancel or a thrown seal into a recovery sheet for a vault with no owner.
 * This tomb's own recovery words, already bound by a real offer failure,
 * stay.
 */
function holdMissingOwner(
  tomb: string,
  note: (words: string) => void,
  block: (next: boolean) => void,
): void {
  block(true);
  if (foreignRecoveryLatch(tomb)) {
    note(MISSING_OWNER);
    return;
  }
  if (joinDraft.failed.length === 0) note(MISSING_OWNER);
}

/**
 * Tab-scoped copy of a failed recovery offer for one tomb.
 *
 * `joinDraft` dies on reload. The directory can already name an owner, and
 * `recoveryOwed(tomb)` would then be false, so Join would skip the sheet. The
 * words are the same sentence already on the form, not a key and not a seal.
 * The tomb id is in the key so a different vault does not inherit the debt.
 */
export function liveJoinRecoveryDebtKey(tomb: string): string {
  return `opensesame.live-join.recovery-owed.${tomb}`;
}

function readRecoveryOwed(tomb: string): string | null {
  if (tomb.length === 0) return null;
  try {
    const words = sessionStore().getItem(liveJoinRecoveryDebtKey(tomb));
    if (words === null || words.length === 0 || words === MISSING_OWNER) {
      return null;
    }
    return words;
  } catch {
    return null;
  }
}

function rememberRecoveryOwed(tomb: string, words: string): void {
  if (tomb.length === 0 || words.length === 0 || words === MISSING_OWNER) {
    return;
  }
  try {
    // Same words the form already shows. A reload has to keep the debt or
    // an owner in the directory opens Join with the sheet skipped.
    // ast-grep-ignore: ts-localstorage-set
    sessionStore().setItem(liveJoinRecoveryDebtKey(tomb), words);
  } catch {
    /* private mode — the in-memory latch is the only hold then */
  }
}

function forgetRecoveryOwed(tomb: string): void {
  if (tomb.length === 0) return;
  try {
    sessionStore().removeItem(liveJoinRecoveryDebtKey(tomb));
  } catch {
    /* nothing was stored */
  }
}

/**
 * Words still owed for this tomb. Session storage wins. A memory-only latch
 * counts only when it was already bound to this tomb (private mode has no
 * storage). An unbound sentence is not copied onto whatever tomb is active.
 */
function recoveryDebtText(tomb: string): string | null {
  if (tomb.length === 0) return null;
  const stored = readRecoveryOwed(tomb);
  if (stored) return stored;
  if (joinDraft.recoveryTomb === tomb && recoveryOwed(tomb)) {
    return joinDraft.failed;
  }
  return null;
}

/**
 * Copy a stored offer failure onto the latch. An owner read calls this.
 * A foreign tomb's sentence can still be sitting on the draft. That is not
 * this tomb's debt, even when the words match, so it must not skip the copy.
 */
function adoptStoredRecoveryDebt(
  tomb: string,
  note: (words: string) => void,
  block: (next: boolean) => void,
): void {
  const stored = readRecoveryOwed(tomb);
  if (!stored) return;
  if (
    joinDraft.recoveryTomb === tomb &&
    joinDraft.sealBlocked &&
    joinDraft.failed === stored
  ) {
    return;
  }
  // Unscoped words that already match this tomb: bind them, don't rewrite.
  if (
    joinDraft.recoveryTomb.length === 0 &&
    joinDraft.sealBlocked &&
    joinDraft.failed === stored
  ) {
    joinDraft.recoveryTomb = tomb;
    return;
  }
  joinDraft.recoveryTomb = tomb;
  block(true);
  note(stored);
}

const recoveryDebtWatchers = new Set<() => void>();

function watchRecoveryDebtReleased(listener: () => void): () => void {
  recoveryDebtWatchers.add(listener);
  return () => {
    recoveryDebtWatchers.delete(listener);
  };
}

/**
 * The recovery sheet finished (`settleRecoveryOffer`). The offer ran, so
 * this tomb no longer owes it. A lock withdraws the sheet without settling
 * it; that path is not this one (`vaultStore` is already locked).
 */
function releaseRecoveryDebt(tomb: string): void {
  forgetRecoveryOwed(tomb);
  // Settling one vault must not wipe another vault's sentence off the draft.
  if (!recoveryOwed(tomb)) return;
  joinDraft.recoveryTomb = "";
  joinDraft.sealBlocked = false;
  joinDraft.failed = "";
  for (const watcher of recoveryDebtWatchers) watcher();
}

subscribeRecoveryOffer(() => {
  if (recoveryKeyOffered()) return;
  if (!vaultStore.isUnlocked()) return;
  releaseRecoveryDebt(vaultStore.activeTomb());
});

/**
 * A seal or offer failure the owner effect will keep. Empty words and the
 * missing-owner sentence are not that debt, so they must not be what an
 * aborted offer leaves behind once an owner record exists.
 */
function sealFailureWords(error: unknown): string {
  const fallback = "This browser could not seal a vault with a passkey";
  const words =
    error instanceof Error && error.message.length > 0
      ? error.message
      : fallback;
  return words === MISSING_OWNER ? fallback : words;
}

/**
 * `owned` is false both when the directory has no owner and when the read
 * throws. Callers that would drop an offer failure need `readFailed`.
 */
async function readDirectoryOwner(tomb: string): Promise<{
  owned: boolean;
  readFailed: boolean;
}> {
  try {
    return {
      owned: directoryHasOwner(await readLocalDirectory(tomb)),
      readFailed: false,
    };
  } catch {
    return { owned: false, readFailed: true };
  }
}

async function directoryOwner(tomb: string): Promise<boolean> {
  return (await readDirectoryOwner(tomb)).owned;
}

/** Why the joiner's own vault cannot be made yet; null when it can. */
function deviceSealProblem(
  vaultStatus: VaultStatus,
  passkeyOk: boolean,
): string | null {
  if (vaultStatus === "unlocked") return null;
  if (!passkeyOk) return "This browser cannot create a passkey vault.";
  return "Create your vault with a passkey before joining.";
}

function askReadiness(
  held: LiveLink | null,
  fields: AskFields,
  vaultStatus: VaultStatus,
  passkeyOk: boolean,
) {
  const candidate = held ?? parseLiveLink(fields.pasted);
  const routes = candidate ? linkRoutes(candidate) : null;
  const link = routes ? candidate : null;
  const needsCode = link?.admission === "invite";
  const normalized = needsCode ? normalizeInviteCode(fields.code) : null;
  const cleanedName = cleanText(fields.name);
  const sealProblem = deviceSealProblem(vaultStatus, passkeyOk);
  const ready =
    link !== null &&
    cleanedName.length > 0 &&
    (!needsCode || normalized !== null) &&
    sealProblem === null;
  return {
    link,
    routes,
    needsCode,
    normalized,
    cleanedName,
    sealProblem,
    ready,
  };
}

/** What the joiner has typed, and the ask it adds up to. */
export function useAsk(held: LiveLink | null, vaultStatus: VaultStatus) {
  const store = useVaultStore();
  const draft = useAskDraft();
  const { fields, setBusy, setSealBusy, setFailed, setAlarm, setSealBlocked } =
    draft;
  const passkeyHost = checkWebauthnHost();
  const passkeyOk = usePasskeyRoad(passkeyHost.ok);
  const sealAbort = useRef<AbortController | null>(null);
  const sealInFlight = useRef(false);
  const activeTomb = vaultStatus === "unlocked" ? store.activeTomb() : "";
  const [ownerProof, setOwnerProof] = useState<{
    tomb: string;
    ok: boolean;
    generation: number;
  } | null>(null);
  const [sealGeneration, setSealGeneration] = useState(0);
  const writeFailure = useRef(setFailed);
  writeFailure.current = setFailed;
  // The sheet can settle while this form is mounted. Storage is already
  // clear; this is the React copy of that release.
  useEffect(
    () =>
      watchRecoveryDebtReleased(() => {
        setSealBlocked(false);
        writeFailure.current("");
      }),
    [setSealBlocked],
  );
  if (vaultStatus !== "unlocked" && ownerProof !== null) setOwnerProof(null);
  useEffect(
    () => () => {
      sealAbort.current?.abort();
    },
    [],
  );
  // Re-derive the latch on every open tomb, including the first paint after
  // a reload that dropped the in-memory copy. Join stays disabled until
  // this read settles. An ownerless or unreadable directory sets the latch.
  // An owner clears the missing-owner hold and a latch that has no failure
  // text. Before that, a recovery debt stored for this tomb is copied back
  // onto the latch: the offer still has to run (offerRecoveryKey threw, or
  // the seal left a real error on purpose). That debt stays up, words and
  // all, until a later seal offers the key or the sheet is settled. An
  // empty failure is not that offer. sealGeneration bumps when a seal
  // finishes so the same tomb is read again.
  useEffect(() => {
    if (vaultStatus !== "unlocked") return;
    const tomb = activeTomb;
    const generation = sealGeneration;
    let live = true;
    const note = (words: string) => {
      writeFailure.current(words);
    };
    const proof = (ok: boolean) => {
      setOwnerProof((current) =>
        current?.tomb === tomb &&
        current.ok === ok &&
        current.generation === generation
          ? current
          : { tomb, ok, generation },
      );
    };
    void readLocalDirectory(tomb).then(
      (directory) => {
        if (!live) return;
        const owned = directoryHasOwner(directory);
        if (owned) {
          // The directory can already name an owner while the recovery
          // sheet has not been offered. A reload drops the in-memory latch,
          // so the debt has to come back from this tomb's session storage
          // before the check below. Dropping the latch here would open
          // Join and skip that sheet. Only a real offer or seal error is
          // that sheet. A missing-owner sentence, or no words at all, is
          // not a recovery debt. Another tomb's sentence is not either:
          // the debt is stored under the tomb it was owed for.
          adoptStoredRecoveryDebt(tomb, note, setSealBlocked);
          if (!recoveryOwed(tomb)) {
            const foreign = foreignRecoveryLatch(tomb);
            setSealBlocked(false);
            if (foreign || joinDraft.failed === MISSING_OWNER) note("");
            if (foreign || joinDraft.recoveryTomb === tomb) {
              joinDraft.recoveryTomb = "";
            }
          } else if (joinDraft.recoveryTomb.length === 0) {
            joinDraft.recoveryTomb = tomb;
          }
        } else {
          holdMissingOwner(tomb, note, setSealBlocked);
        }
        proof(owned);
      },
      () => {
        if (!live) return;
        holdMissingOwner(tomb, note, setSealBlocked);
        proof(false);
      },
    );
    return () => {
      live = false;
    };
  }, [activeTomb, sealGeneration, setSealBlocked, vaultStatus]);
  const readiness = askReadiness(held, fields, vaultStatus, passkeyOk);
  const ownerOpen =
    vaultStatus !== "unlocked" ||
    (ownerProof?.tomb === activeTomb && ownerProof.ok);
  // sealBusy is the flag the form already renders. The ref covers the commit
  // before that state lands. Join stays shut until ensureOwnerPerson returns.
  // A seal error latches sealBlocked. The vault can already look open before
  // rollback is visible. Editing the form or clearing failed must not open
  // Join on that ownerless vault. A later successful seal lifts the latch.
  // Finding an owner lifts the missing-owner hold and a latch that has
  // no failure text. A latch left up so the recovery offer can run stays
  // up. Until that read settles, Join stays shut.
  const ready =
    readiness.ready &&
    !draft.sealBusy &&
    !sealInFlight.current &&
    !draft.sealBlocked &&
    draft.failed.length === 0 &&
    ownerOpen;
  const { link, normalized, cleanedName } = readiness;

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
        setSealGeneration((generation) => generation + 1);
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
      setSealGeneration((generation) => generation + 1);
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

  async function ask(): Promise<void> {
    if (joinDraft.sealBlocked) return;
    if (sealInFlight.current || draft.sealBusy) return;
    if (!link || !ready) return;
    setBusy(true);
    setFailed("");
    const stillWanted = draftStillOpen();
    try {
      if (vaultStatus === "unlocked") {
        const owned = await directoryOwner(store.activeTomb());
        if (!stillWanted()) return;
        if (!owned) {
          setSealBlocked(true);
          reportLiveOutcome("Live session", MISSING_OWNER);
          setFailed(MISSING_OWNER);
          return;
        }
      }
      const trust = await liveUiSeams.joinTrust(cleanText(fields.peerTrust));
      if (!stillWanted()) return;
      if (trust.blocked) {
        reportLiveOutcome("Live session", trust.blocked);
        setAlarm(trust.blocked);
        setFailed(trust.blocked);
        return;
      }
      await joinLive({
        link,
        code: normalized,
        name: cleanedName,
        note: cleanText(fields.note),
        transport: liveUiSeams.transport,
        useRoutes: fields.useRoutes,
        carriers: liveUiSeams.carriers,
        peerTrustSignal: trust.peerTrustSignal,
        unverifiedManual: trust.unverifiedManual,
        rememberedPeerFingerprint: trust.rememberedPeerFingerprint,
        minimumPeerTrustEpoch: trust.minimumPeerTrustEpoch,
        stillWanted,
      });
      if (!stillWanted()) return;
      requestVaultEntry();
    } catch (error) {
      if (!stillWanted()) return;
      const refused = error instanceof Error ? liveTrustRefusal(error) : null;
      const words = refused ?? "This browser could not make a request code";
      reportLiveOutcome("Live session", words);
      setAlarm(refused === "This peer's key changed" ? refused : "");
      setFailed(words);
    } finally {
      setBusy(false);
    }
  }

  return {
    ...draft,
    ...readiness,
    ready,
    passkeyHost,
    passkeyOk,
    ask,
    sealOwnVault,
  };
}
