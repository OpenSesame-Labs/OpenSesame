/** Link, identity, and peer-trust fields for the live join form. */
import type { LiveLink } from "@opensesame/app-core/lib/live/link.js";
import { NAME_MAX, NOTE_MAX } from "@opensesame/app-core/lib/live/messages.js";
import { MIN_MASTER_PASSWORD_LENGTH } from "@opensesame/app-core/lib/vault/prefs.js";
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

export function JoinVaultSealFields({
  password,
  confirm,
  busy,
  setPassword,
  setConfirm,
}: {
  password: string;
  confirm: string;
  busy: boolean;
  setPassword: (next: string) => void;
  setConfirm: (next: string) => void;
}) {
  return (
    <fieldset className="fieldset">
      <legend>Create your own vault</legend>
      <p className="live-help">
        <IconInfo size={14} aria-hidden="true" /> This is your vault, separate
        from the owner’s. It keeps your own items.
      </p>
      <div className="field">
        <label htmlFor="live-vault-password">Your vault password</label>
        <input
          id="live-vault-password"
          type="password"
          autoComplete="new-password"
          aria-describedby="live-password-rules"
          value={password}
          disabled={busy}
          onChange={(event) => setPassword(event.target.value)}
        />
      </div>
      <p className="live-help" id="live-password-rules">
        {MIN_MASTER_PASSWORD_LENGTH} characters or more. Three or four words
        together work well.
      </p>
      <div className="field">
        <label htmlFor="live-vault-password-again">Type it again</label>
        <input
          id="live-vault-password-again"
          type="password"
          autoComplete="new-password"
          value={confirm}
          disabled={busy}
          onChange={(event) => setConfirm(event.target.value)}
        />
      </div>
      <p className="live-help">
        We can’t reset this for you. Later, you can save a recovery key in
        Settings, under Security.
      </p>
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
