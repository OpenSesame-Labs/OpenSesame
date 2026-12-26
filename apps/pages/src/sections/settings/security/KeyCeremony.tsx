import type {
  UnlockMethodId,
  WebauthnHostCheck,
} from "@opensesame/app-core/lib/vault/unlock-methods.js";
import {
  type CeremonyAlt,
  CeremonyAlts,
  CeremonyShell,
} from "../../../components/CeremonyShell.js";
import { IconPasskey, IconTrash } from "../../../components/Icons.js";
import { useVaultStore } from "../../../lib/vault/hooks.js";
import {
  KEY_NOUN,
  KEY_TITLE,
  type KeyKind,
  type KeyView,
  keyIcon,
} from "./key-kinds.js";
import type { Run } from "./run.js";
import { SecretKeyCard } from "./SecretKeyCard.js";

export {
  KEY_NOUN,
  KEY_TITLE,
  type KeyKind,
  type KeyView,
  keyIcon,
} from "./key-kinds.js";

const ENROLL_PASSKEY_PARAM = "enroll-passkey";

/**
 * The card for one key (CeremonyShell): what it guards, when it is asked
 * for, the fields, and the one action inside the card. The same card is
 * step 1 of the authenticator ceremony on a keyless vault, so the PIN form
 * exists exactly once (docs/design/canvases/auth-flow/AddKey.dc.html).
 */
export function KeyCard({
  kind,
  view,
  enrolled,
  host,
  busy,
  run,
  onDone,
  /** In the authenticator sheet: say why a key comes first. */
  reason,
}: {
  kind: KeyKind;
  view: KeyView;
  /** Which keys the vault has now — decides the last-key rule and "after". */
  enrolled: UnlockMethodId[];
  host: WebauthnHostCheck;
  busy: boolean;
  run: Run;
  onDone: () => void;
  reason?: "authenticator";
}) {
  const store = useVaultStore();
  // A password or PIN wrap never opens the header (ADR 0180), so it is not a
  // remaining opener: removing the passkey is disabled when only such a wrap
  // would be left, or nothing at all.
  const openers = enrolled.filter((id) => id !== "password" && id !== "pin");
  const lastKey = view === "remove" && !openers.some((id) => id !== kind);
  const others = openers.filter((id) => id !== kind);
  const legacyLeft = enrolled.some(
    (id) => id !== kind && (id === "password" || id === "pin"),
  );
  const noun = KEY_NOUN[kind];

  if (view === "remove") {
    const after = lastKey
      ? legacyLeft
        ? "a password or PIN wrap cannot open this vault"
        : "nothing opens this vault"
      : `unlock with the ${others.map((id) => KEY_NOUN[id]).join(" or ")} only`;
    return (
      <CeremonyShell
        name={removeName(kind)}
        facts={[
          { key: "After", value: after },
          { key: "Vault", value: "untouched; nothing inside changes" },
        ]}
        primary={{
          label: `Remove ${noun}`,
          tone: "danger",
          disabled: lastKey,
          busy,
          onClick: () =>
            void run(async () => {
              if (kind === "passkey") await store.removePasskey();
              else if (kind === "pin") await store.removePin();
              else await store.removePassword();
              onDone();
            }, `${KEY_TITLE[kind]} unlock removed.`),
        }}
      >
        {lastKey ? (
          <p className="hint">
            {legacyLeft
              ? "A password or PIN wrap cannot open this vault. Keep this key."
              : "Your only key."}
          </p>
        ) : null}
      </CeremonyShell>
    );
  }

  if (kind === "passkey") {
    if (!host.ok) {
      return (
        <CeremonyShell
          ok={false}
          top="Passkeys need a hostname"
          name={`${host.hostname} is a raw IP`}
          facts={
            host.fixUrl
              ? [
                  { key: "Same vault", value: "localhost reads the same data" },
                  { key: "Then", value: "creation resumes on its own" },
                ]
              : [
                  {
                    key: "Use",
                    value: "a DNS hostname, such as Tailscale MagicDNS",
                  },
                ]
          }
          primary={
            host.fixUrl
              ? {
                  label: "Continue on localhost",
                  busy,
                  onClick: () => {
                    const url = new URL(host.fixUrl ?? "");
                    url.searchParams.set(ENROLL_PASSKEY_PARAM, "1");
                    window.location.assign(url);
                  },
                }
              : undefined
          }
        />
      );
    }
    return (
      <CeremonyShell
        ok
        top={view === "change" ? "Enrolled" : undefined}
        name="Passkey · this browser"
        facts={[
          { key: "Guards", value: "the vault key, held by the authenticator" },
          {
            key: "Asked",
            value:
              reason === "authenticator"
                ? "at unlock, as step 1; the code follows it"
                : "at unlock, as step 1",
          },
          { key: "Where", value: host.hostname },
        ]}
        primary={{
          label: "Create passkey",
          icon: <IconPasskey size={18} />,
          busy,
          onClick: () =>
            void run(async () => {
              await store.enrollPasskey();
              onDone();
            }, "Passkey unlock enrolled."),
        }}
      />
    );
  }

  if (kind !== "pin") return null;
  return (
    <SecretKeyCard
      kind="pin"
      view={view}
      busy={busy}
      run={run}
      onDone={onDone}
      reason={reason}
    />
  );
}

function removeName(kind: KeyKind): string {
  return kind === "passkey"
    ? "Passkey · this browser"
    : kind === "pin"
      ? "PIN · this device"
      : "Master password";
}

/**
 * A key's whole sheet body: its card, then the other keys as alternatives
 * that expand the same card in place — "Use a passkey instead" while adding,
 * "Add a passkey" while changing or removing (the road the last-key rule
 * points at). Never a second dialect of form. A password or PIN does not
 * seal the vault header.
 */
export function KeyCeremony({
  kind,
  view,
  enrolled,
  host,
  busy,
  run,
  onDone,
  reason,
}: {
  kind: KeyKind;
  view: KeyView;
  enrolled: UnlockMethodId[];
  host: WebauthnHostCheck;
  busy: boolean;
  run: Run;
  onDone: () => void;
  reason?: "authenticator";
}) {
  const others = (["passkey"] as const).filter(
    (id) => id !== kind && !enrolled.includes(id),
  );
  const alts: CeremonyAlt[] = [];
  if (view === "change") {
    // The road the last-key rule points at lives beside the removal, in the
    // same sheet: the confirmation card expands here, under the change form.
    alts.push({
      id: "remove",
      label: `Remove this ${KEY_NOUN[kind]}`,
      icon: <IconTrash size={16} />,
      render: () => (
        <KeyCard
          kind={kind}
          view="remove"
          enrolled={enrolled}
          host={host}
          busy={busy}
          run={run}
          onDone={onDone}
        />
      ),
    });
  }
  alts.push(
    ...others.map(
      (id): CeremonyAlt => ({
        id,
        label:
          view === "add"
            ? `Use a ${KEY_NOUN[id]} instead`
            : `Add a ${KEY_NOUN[id]}`,
        icon: keyIcon(id),
        render: () => (
          <KeyCard
            kind={id}
            view="add"
            enrolled={enrolled}
            host={host}
            busy={busy}
            run={run}
            onDone={onDone}
            reason={reason}
          />
        ),
      }),
    ),
  );
  return (
    <>
      <KeyCard
        kind={kind}
        view={view}
        enrolled={enrolled}
        host={host}
        busy={busy}
        run={run}
        onDone={onDone}
        reason={reason}
      />
      <CeremonyAlts alts={alts} />
    </>
  );
}
