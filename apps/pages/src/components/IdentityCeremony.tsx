import type { ConnectorStatus } from "@opensesame/app-core/lib/connectors.js";
import { isDeviceIdentityMode } from "@opensesame/app-core/lib/device-identity.js";
import { beginSignIn } from "@opensesame/app-core/lib/federation.js";
import {
  FRESH_GUEST_SIGN_OUT_MESSAGE,
  claimGuestAuth,
} from "@opensesame/app-core/lib/guest-auth.js";
import {
  adoptToken,
  clearSession,
  connectFreshProvisional,
  ensureIdentitySession,
  identityBase,
} from "@opensesame/app-core/lib/identity.js";
import { routerSeam } from "@opensesame/app-core/lib/router-seam.js";
import { signOut } from "@opensesame/app-core/lib/session-exit.js";
import { noWayIn } from "@opensesame/app-core/lib/settings.js";
import {
  ADD_PROVIDER_ROUTE,
  chosenUpstream,
} from "@opensesame/app-core/lib/setup.js";
import { briefOrigin } from "@opensesame/os-domain";
import { useState } from "react";
import { useGuestsAllowed } from "../bindings/guest-access.js";
import { useIdentitySession } from "../bindings/identity.js";
import { type CeremonyAlt, CeremonyShell } from "./CeremonyShell.js";
import { FieldShell } from "./FieldShell.js";
import { FormCommit } from "./FormCommit.js";
import {
  IconLogin,
  IconPower,
  IconRefresh,
  IconTerminal,
  IconUser,
} from "./Icons.js";
import { StatusMark } from "./StatusMark.js";
import { StatusNote } from "./StatusNote.js";
export const identityCeremonyDependencies = {
  useIdentitySession,
  beginSignIn,
  chosenUpstream,
  openProviders: (): void => routerSeam.navigate(ADD_PROVIDER_ROUTE),
  claimGuestAuth,
  connectFreshProvisional,
  adoptToken,
  clearSession,
  identityBase,
  signOut,
  ensureIdentitySession,
  isDeviceIdentityMode,
};

/** `prn_` and the thumbprint of the vault's identity key; a random one is shorter. */
const VAULT_KEY_PRINCIPAL = /^prn_[\w-]{43}$/;

type Flash = { tone: "ok" | "warn" | "err"; text: string } | null;

/**
 * How long this credential has left, in words.
 *
 * A pasted CLI token has no stated horizon — only the API knows it — and
 * inventing one would be worse than saying so: a countdown that is a guess
 * gets believed exactly as much as one that is not.
 */
export function expiryPhrase(
  expiresAt: string | undefined,
  now: number,
): string {
  if (!expiresAt) return "not stated";
  const at = Date.parse(expiresAt);
  if (Number.isNaN(at)) return "not stated";
  const seconds = Math.round((at - now) / 1000);
  if (seconds <= 0) return "expired";
  if (seconds < 90) return `in ${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `in ${hours} h`;
  return `in ${Math.round(hours / 24)} d`;
}

/**
 * The Identity ceremony.
 *
 * Signing in was already real here. What was missing is everything around it:
 * the sheet never said *which* principal you were, who issued the credential
 * or when it lapses — so a signed-in Identity glyph opened onto a page whose
 * only content was two buttons offering to sign in again.
 */
export function IdentityCeremony({
  connector,
  onClose,
}: {
  connector: ConnectorStatus;
  onClose: () => void;
}) {
  const session = identityCeremonyDependencies.useIdentitySession();
  const upstream = identityCeremonyDependencies.chosenUpstream();
  const [flash, setFlash] = useState<Flash>(null);
  const [busy, setBusy] = useState<"guest" | "refresh" | null>(null);
  const guestsAllowed = useGuestsAllowed();
  const requiresSignOut = flash?.text === FRESH_GUEST_SIGN_OUT_MESSAGE;
  // A bearer-only or adopted session has no cookie to renew from: clearing it
  // to "refresh" would mint another principal and strand its data. This
  // device's own plane has no cookies either: its session keeps its principal
  // only while that is the vault's key, not one given out at random.
  const renewable =
    session !== null &&
    !session.adopted &&
    (identityCeremonyDependencies.isDeviceIdentityMode()
      ? VAULT_KEY_PRINCIPAL.test(session.principalId)
      : !session.bearerOnly);

  const issuer = briefOrigin(
    session?.issuerOrigin ?? identityCeremonyDependencies.identityBase(),
  );

  function refresh() {
    setBusy("refresh");
    setFlash(null);
    void (async () => {
      try {
        // Drop the credential first: `ensureIdentitySession` reuses a live one,
        // so refreshing without clearing would be a no-op that reports success.
        identityCeremonyDependencies.clearSession();
        await identityCeremonyDependencies.ensureIdentitySession();
        setFlash({ tone: "ok", text: "Session refreshed." });
      } catch (caught) {
        setFlash({
          tone: "err",
          text: caught instanceof Error ? caught.message : "Refresh failed.",
        });
      } finally {
        setBusy(null);
      }
    })();
  }

  function startGuest() {
    setBusy("guest");
    setFlash(null);
    void (async () => {
      try {
        await identityCeremonyDependencies.connectFreshProvisional();
        await identityCeremonyDependencies.claimGuestAuth();
        onClose();
      } catch (caught) {
        setFlash({
          tone: "err",
          text:
            caught instanceof Error ? caught.message : "Guest login failed.",
        });
      } finally {
        setBusy(null);
      }
    })();
  }

  const alts: CeremonyAlt[] = [
    // Only meaningful with a session to replace. Signed out, the two front
    // doors are both promoted into the card instead of hidden a click deep.
    ...(session && upstream
      ? [
          {
            id: "someone-else",
            label: "Sign in as someone else",
            icon: <IconUser size={18} />,
            render: () => (
              <>
                <FormCommit
                  label={`Sign in with ${upstream.accountKind}`}
                  icon={<IconLogin size={18} />}
                  onClick={() => {
                    identityCeremonyDependencies.clearSession();
                    void identityCeremonyDependencies.beginSignIn(upstream);
                  }}
                />
              </>
            ),
          },
        ]
      : []),
    {
      id: "cli-token",
      label: "Use a token from the CLI",
      icon: <IconTerminal size={18} />,
      render: () => <AdoptTokenPanel onDone={setFlash} />,
    },
  ];

  return (
    <>
      {requiresSignOut ? (
        <div className="actions status-mark-reserved">
          <StatusMark tone="err" label={flash.text} />
          <FormCommit
            label="Sign out to continue"
            icon={<IconPower size={18} />}
            onClick={() => {
              identityCeremonyDependencies.signOut();
              onClose();
            }}
          />
        </div>
      ) : null}
      <CeremonyShell
        ok={connector.tone === "live" && !requiresSignOut}
        top={
          requiresSignOut
            ? "Browser session detected"
            : session
              ? "Session active"
              : "No session"
        }
        name={
          requiresSignOut
            ? "Sign out before continuing"
            : (session?.principalId ?? "Not signed in")
        }
        facts={[
          { key: "Issuer", value: issuer || "not configured" },
          {
            key: "Expires",
            value: session ? expiryPhrase(session.expiresAt, Date.now()) : "—",
          },
        ]}
        primary={
          requiresSignOut || (session && !renewable)
            ? undefined
            : session
              ? {
                  label: busy === "refresh" ? "Refreshing…" : "Refresh session",
                  icon: <IconRefresh size={18} />,
                  onClick: refresh,
                  busy: busy === "refresh",
                }
              : upstream
                ? {
                    label: `Sign in with ${upstream.accountKind}`,
                    choice: true,
                    onClick: () => {
                      void identityCeremonyDependencies.beginSignIn(upstream);
                    },
                    disabled: busy !== null,
                  }
                : {
                    label: noWayIn()
                      ? "Add a sign-in provider"
                      : "Choose how to sign in",
                    choice: true,
                    onClick: () => {
                      identityCeremonyDependencies.openProviders();
                      onClose();
                    },
                    disabled: busy !== null,
                  }
        }
        secondary={
          requiresSignOut || session || !guestsAllowed
            ? undefined
            : {
                label: busy === "guest" ? "Connecting…" : "Use this device",
                choice: true,
                busy: busy === "guest",
                disabled: busy !== null,
                onClick: startGuest,
              }
        }
        alts={requiresSignOut ? [] : alts}
      />
      <StatusNote title="Identity" message={flash} />
    </>
  );
}

/** `opensesame login` prints a bearer; this adopts it without a round trip. */
function AdoptTokenPanel({ onDone }: { onDone: (flash: Flash) => void }) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <>
      <FieldShell
        id="ceremony-adopt-token"
        label="Access token"
        type="password"
        mono
        autoComplete="off"
        lead={<IconTerminal size={17} />}
        placeholder="paste the bearer printed by opensesame login"
        value={token}
        onValueChange={setToken}
      />
      <div className="actions">
        <FormCommit
          label={busy ? "Adopting…" : "Use this token"}
          disabled={busy || token.trim() === ""}
          busy={busy}
          onClick={() => {
            setBusy(true);
            void (async () => {
              try {
                await identityCeremonyDependencies.adoptToken(token.trim());
                setToken("");
                onDone({ tone: "ok", text: "Token adopted." });
              } catch (caught) {
                onDone({
                  tone: "err",
                  text:
                    caught instanceof Error
                      ? caught.message
                      : "That token was not accepted.",
                });
              } finally {
                setBusy(false);
              }
            })();
          }}
        />
      </div>
    </>
  );
}
