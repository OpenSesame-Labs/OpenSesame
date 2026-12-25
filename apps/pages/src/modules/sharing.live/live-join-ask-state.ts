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
import { checkWebauthnHost } from "@opensesame/app-core/lib/vault/unlock-methods.js";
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
import { sealJoinerVault } from "./live-join-vault-seal.js";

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
  // is not recovery. A later successful seal lifts the hold, and so does an
  // open vault that already has an owner.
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
  useEffect(
    () => () => {
      sealAbort.current?.abort();
    },
    [],
  );
  // Recovery other than a new seal: the open vault already has an owner
  // (rollback restored one, or the person sealed it from the door). An
  // ownerless unlock stays shut.
  useEffect(() => {
    if (!draft.sealBlocked || vaultStatus !== "unlocked") return;
    const tomb = store.activeTomb();
    let live = true;
    void readLocalDirectory(tomb).then(
      (directory) => {
        if (!live || !joinDraft.sealBlocked) return;
        if (directoryHasOwner(directory)) setSealBlocked(false);
      },
      () => {
        // Unreadable directory stays ownerless. Join stays shut.
      },
    );
    return () => {
      live = false;
    };
  }, [draft.sealBlocked, setSealBlocked, store, vaultStatus]);
  const readiness = askReadiness(held, fields, vaultStatus, passkeyOk);
  // sealBusy is the flag the form already renders. The ref covers the commit
  // before that state lands. Join stays shut until ensureOwnerPerson returns.
  // A seal error latches sealBlocked. The vault can already look open before
  // rollback is visible. Editing the form or clearing failed must not open
  // Join on that ownerless vault. A later successful seal lifts the latch,
  // and so does finding an owner already on the open vault.
  const ready =
    readiness.ready &&
    !draft.sealBusy &&
    !sealInFlight.current &&
    !draft.sealBlocked &&
    draft.failed.length === 0;
  const { link, normalized, cleanedName } = readiness;

  async function sealOwnVault(): Promise<void> {
    if (sealInFlight.current) return;
    if (vaultStatus === "unlocked") return;
    if (!passkeyOk) {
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
    setFailed("");
    try {
      await sealJoinerVault({
        store,
        vaultStatus,
        cleanedName: cleaned,
        signal: controller.signal,
      });
      setSealBlocked(false);
    } catch (error) {
      // Abort still counts. A cancelled seal can leave the passkey vault
      // without an owner, and Join must not open on the way out.
      setSealBlocked(true);
      if (controller.signal.aborted) return;
      const words =
        error instanceof Error
          ? error.message
          : "This browser could not seal a vault with a passkey";
      reportLiveOutcome("Live session", words);
      setFailed(words);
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