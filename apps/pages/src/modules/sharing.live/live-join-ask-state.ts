import { normalizeInviteCode } from "@opensesame/app-core/lib/join/invite.js";
import {
  type LiveLink,
  parseLiveLink,
} from "@opensesame/app-core/lib/live/link.js";
import { cleanText } from "@opensesame/app-core/lib/live/messages.js";
import { reportLiveOutcome } from "@opensesame/app-core/lib/live/outcome-notices.js";
import { linkRoutes } from "@opensesame/app-core/lib/live/routes.js";
import { joinLive } from "@opensesame/app-core/lib/live/session.js";
import { ensureOwnerPerson } from "@opensesame/app-core/lib/local-directory-bootstrap.js";
import { masterPasswordProblem } from "@opensesame/app-core/lib/vault/prefs.js";
import { sealNewVault } from "@opensesame/app-core/lib/vaults.js";
import { useState } from "react";
import { useVaultStore } from "../../lib/vault/hooks.js";
import { requestVaultEntry } from "./live-entry.js";
import {
  draftStillOpen,
  joinDraft,
  liveUiSeams,
  useDraftField,
} from "./live-hooks.js";
import { liveTrustRefusal } from "./live-join-trust.js";

/** The in-memory join draft, with device-sealing fields kept only in this mount. */
function useAskDraft() {
  const [pasted, setPasted] = useDraftField("pasted");
  const [code, setCode] = useDraftField("code");
  const [name, setName] = useDraftField("name");
  const [note, setNote] = useDraftField("note");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [peerTrust, setPeerTrust] = useDraftField("peerTrust");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useDraftField("failed");
  const [alarm, setAlarm] = useDraftField("alarm");
  const [useRoutes, setRoutesState] = useState(joinDraft.useRoutes);
  const setUseRoutes = (next: boolean) => {
    joinDraft.useRoutes = next;
    setRoutesState(next);
  };
  return {
    fields: {
      pasted,
      code,
      name,
      note,
      peerTrust,
      useRoutes,
      password,
      confirm,
    },
    set: {
      setPasted,
      setCode,
      setName,
      setNote,
      setPeerTrust: (next: string) => {
        setPeerTrust(next);
        setAlarm("");
        setFailed("");
      },
      setUseRoutes,
      setPassword,
      setConfirm,
    },
    busy,
    failed,
    alarm,
    setBusy,
    setFailed,
    setAlarm,
  };
}

type AskFields = ReturnType<typeof useAskDraft>["fields"];
export type VaultStatus = "empty" | "locked" | "unlocked";

/** Why the joiner's own vault cannot be made yet; null when it can. */
function deviceSealProblem(
  vaultStatus: VaultStatus,
  { password, confirm }: AskFields,
): string | null {
  if (vaultStatus === "unlocked") return null;
  if (password.length === 0) return "Choose a password for your own vault.";
  const weak = masterPasswordProblem(password);
  if (weak !== null) return weak;
  if (confirm.length === 0) return "Type your vault password again.";
  return password === confirm ? null : "The two passwords are not the same.";
}

function askReadiness(
  held: LiveLink | null,
  fields: AskFields,
  vaultStatus: VaultStatus,
) {
  const candidate = held ?? parseLiveLink(fields.pasted);
  const routes = candidate ? linkRoutes(candidate) : null;
  const link = routes ? candidate : null;
  const needsCode = link?.admission === "invite";
  const normalized = needsCode ? normalizeInviteCode(fields.code) : null;
  const cleanedName = cleanText(fields.name);
  const sealProblem = deviceSealProblem(vaultStatus, fields);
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
  const { fields, setBusy, setFailed, setAlarm } = draft;
  const readiness = askReadiness(held, fields, vaultStatus);
  const { link, ready, normalized, cleanedName } = readiness;
  async function ask(): Promise<void> {
    if (!link || !ready) return;
    setBusy(true);
    setFailed("");
    // Closed or signed out meanwhile, an ask starts nothing, says nothing and
    // leaves alone whatever session has replaced it.
    const stillWanted = draftStillOpen();
    try {
      if (vaultStatus === "empty") {
        await store.create(fields.password);
        await ensureOwnerPerson(store.activeTomb(), cleanedName);
      } else if (vaultStatus === "locked") {
        // The old vault is locked and cannot be opened from here. Make a new
        // sealed vault for this person; the locked vault stays on the device.
        await sealNewVault(cleanedName, { shareKey: false });
        await store.create(fields.password);
        await ensureOwnerPerson(store.activeTomb(), cleanedName);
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

  return { ...draft, ...readiness, ask };
}
