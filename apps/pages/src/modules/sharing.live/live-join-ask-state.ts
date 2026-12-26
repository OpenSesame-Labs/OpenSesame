import type { LiveLink } from "@opensesame/app-core/lib/live/link.js";
import { cleanText } from "@opensesame/app-core/lib/live/messages.js";
import { reportLiveOutcome } from "@opensesame/app-core/lib/live/outcome-notices.js";
import { joinLive } from "@opensesame/app-core/lib/live/session.js";
import { checkWebauthnHost } from "@opensesame/app-core/lib/vault/unlock-methods.js";
import { useCallback, useState } from "react";
import { useVaultStore } from "../../lib/vault/hooks.js";
import { usePasskeyRoad } from "../../screens/unlock/use-passkey-road.js";
import { requestVaultEntry } from "./live-entry.js";
import {
  draftStillOpen,
  joinDraft,
  liveUiSeams,
  useDraftField,
} from "./live-hooks.js";
import {
  type AskFields,
  type VaultStatus,
  askReadiness,
  directoryOwner,
  useOwnerProof,
} from "./live-join-owner-proof.js";
import {
  MISSING_OWNER,
  liveJoinRecoveryDebtKey,
} from "./live-join-recovery-debt.js";
import { useSealOwnVault } from "./live-join-seal.js";
import { liveTrustRefusal } from "./live-join-trust.js";

export type { VaultStatus };
export { MISSING_OWNER, liveJoinRecoveryDebtKey };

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

/** What the joiner has typed, and the ask it adds up to. */
export function useAsk(held: LiveLink | null, vaultStatus: VaultStatus) {
  const store = useVaultStore();
  const draft = useAskDraft();
  const { fields, setBusy, setSealBusy, setFailed, setAlarm, setSealBlocked } =
    draft;
  const passkeyHost = checkWebauthnHost();
  const passkeyOk = usePasskeyRoad(passkeyHost.ok);
  const activeTomb = vaultStatus === "unlocked" ? store.activeTomb() : "";
  const [sealGeneration, setSealGeneration] = useState(0);
  const ownerProof = useOwnerProof(
    activeTomb,
    vaultStatus,
    sealGeneration,
    setSealBlocked,
    setFailed,
  );
  const { sealOwnVault, sealInFlight } = useSealOwnVault({
    store,
    vaultStatus,
    passkeyOk,
    fields,
    setFailed,
    setSealBusy,
    setSealBlocked,
    bumpSealGeneration: () => setSealGeneration((generation) => generation + 1),
  });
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
