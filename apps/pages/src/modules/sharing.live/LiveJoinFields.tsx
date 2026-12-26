/** Link, identity, and peer-trust fields for the live join form. */
import type { LiveLink } from "@opensesame/app-core/lib/live/link.js";
import { formatLiveLink } from "@opensesame/app-core/lib/live/link.js";
import { NAME_MAX, NOTE_MAX } from "@opensesame/app-core/lib/live/messages.js";
import type { WebauthnHostCheck } from "@opensesame/app-core/lib/vault/unlock-methods.js";
import { FieldShell } from "../../components/FieldShell.js";
import {
  IconInfo,
  IconSecret,
  IconShare,
  IconUser,
} from "../../components/Icons.js";
import { StatusMark } from "../../components/StatusMark.js";

type PersonFields = Readonly<{
  needsCode: boolean;
  code: string;
  name: string;
  note: string;
  busy: boolean;
  setCode: (next: string) => void;
  setName: (next: string) => void;
  setNote: (next: string) => void;
}>;

export function LiveLinkField({
  pasted,
  link,
  busy,
  setPasted,
}: {
  pasted: string;
  link: LiveLink | null;
  busy: boolean;
  setPasted: (next: string) => void;
}) {
  return (
    <FieldShell
      id="live-link"
      label="Session link"
      type="text"
      mono
      autoComplete="off"
      lead={<IconShare size={17} />}
      value={pasted}
      disabled={busy}
      status={
        pasted && !link ? (
          <StatusMark tone="err" label="Not a live-session link" />
        ) : null
      }
      onValueChange={setPasted}
    />
  );
}

export function JoinPersonFields(props: PersonFields) {
  const { needsCode, code, name, note, busy, setCode, setName, setNote } =
    props;
  return (
    <>
      {needsCode ? (
        <FieldShell
          id="live-code"
          label="Code"
          mono
          autoComplete="off"
          placeholder="XXXX-XXXX"
          lead={<IconSecret size={17} />}
          value={code}
          disabled={busy}
          onValueChange={setCode}
        />
      ) : null}
      <FieldShell
        id="live-name"
        label="Your name"
        autoComplete="nickname"
        lead={<IconUser size={17} />}
        value={name}
        disabled={busy}
        onValueChange={(next) => setName(next.slice(0, NAME_MAX))}
      />
      <FieldShell
        id="live-note"
        label="Note"
        placeholder="Optional"
        value={note}
        disabled={busy}
        onValueChange={(next) => setNote(next.slice(0, NOTE_MAX))}
      />
    </>
  );
}

export function JoinVaultPasskeySeal({
  host,
  passkeyOk,
  busy,
  onSeal,
  link = null,
  ownerRepair = false,
  recoveryOwed = false,
}: {
  host: WebauthnHostCheck;
  passkeyOk: boolean;
  busy: boolean;
  onSeal: () => void;
  /**
   * The join link in hand, so the localhost fix can reopen it there. The
   * draft and every origin-scoped store stay on this tab's origin — a
   * `location.assign` would throw them away.
   */
  link?: LiveLink | null;
  /** Open vault missing an owner: record the owner without a new passkey seal. */
  ownerRepair?: boolean;
  /**
   * Owner is already in the directory and the recovery sheet is still owed.
   * That is not the missing-owner repair.
   */
  recoveryOwed?: boolean;
}) {
  const mode = recoveryOwed ? "recovery" : ownerRepair ? "owner" : "seal";
  const passkeyGated = mode === "seal" && (!host.ok || !passkeyOk);
  const help =
    mode === "recovery"
      ? "This vault has an owner. The recovery key still has to be saved before you join."
      : mode === "owner"
        ? "This open vault has no owner yet. Record yourself as the owner before you join."
        : "This is your vault, separate from the owner’s. Seal it with a passkey before you join. Later, you can save a recovery key in Settings, under Security.";
  /**
   * Loopback steering without data loss: the same join link opens on
   * localhost in a new tab, so this tab's draft (in memory) and the
   * origin-scoped link copy and vault are left untouched. `location.assign`
   * would move this tab onto an origin that holds none of it.
   */
  const continueOnLocalhost = () => {
    if (!host.fixUrl) return;
    window.open(
      link ? formatLiveLink(host.fixUrl, link) : host.fixUrl,
      "_blank",
      "noopener",
    );
  };
  return (
    <fieldset className="fieldset">
      <legend>Create your own vault</legend>
      <p className="live-help">
        <IconInfo size={14} aria-hidden="true" /> {help}
      </p>
      <button
        type="button"
        className="btn"
        disabled={busy || passkeyGated}
        onClick={onSeal}
      >
        {mode === "recovery"
          ? "Offer recovery key"
          : mode === "owner"
            ? "Record vault owner"
            : "Create vault with passkey"}
      </button>
      {mode === "seal" && !host.ok ? (
        <p className="live-help" role="status">
          {host.reason}
          {host.fixUrl ? (
            <>
              {" "}
              <button
                type="button"
                className="unlock__switch"
                onClick={continueOnLocalhost}
              >
                Continue on localhost
              </button>{" "}
              opens this join link in a new tab; this tab keeps everything you
              entered.
            </>
          ) : null}
        </p>
      ) : mode === "seal" && !passkeyOk ? (
        <p className="live-help" role="status">
          This browser cannot create a passkey vault.
        </p>
      ) : null}
    </fieldset>
  );
}

export function PeerTrustField({
  peerTrust,
  busy,
  setPeerTrust,
}: {
  peerTrust: string;
  busy: boolean;
  setPeerTrust: (next: string) => void;
}) {
  return (
    <FieldShell
      id="live-peer-trust"
      label="Peer trust signal"
      type="password"
      mono
      autoComplete="off"
      value={peerTrust}
      disabled={busy}
      onValueChange={setPeerTrust}
    />
  );
}
