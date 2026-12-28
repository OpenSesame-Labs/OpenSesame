/**
 * The front door of a device that holds more than one vault (ADR 0089).
 *
 * Before anything is unlocked there is a choice to make, and the old screen
 * made it silently — the Unlock form opened on whichever tomb the boot pointer
 * named, and the others were reachable only after unlocking that one. This
 * screen puts the choice first: every vault on the device and a way to seal
 * a new one. Picking a vault lands on
 * its own Unlock form; All vaults in the account menu leads back.
 *
 * Names stay honest: a project's name is sealed inside it, so its row says
 * `project · 4f2a` and "unlock to see the name" — nothing typed as a name
 * ever appears here before unlock.
 */

import type { FederatedProviderSummary } from "@opensesame/app-core/lib/providers.js";
import {
  signOut,
  switchAccount,
} from "@opensesame/app-core/lib/session-exit.js";
import { noWayIn } from "@opensesame/app-core/lib/settings.js";
import {
  type DeviceVault,
  NEW_GUEST_ROAD,
  sealNewVault,
  switchVault,
} from "@opensesame/app-core/lib/vaults.js";
import { useEffect, useRef, useState } from "react";
import { SignInPanel } from "../bindings/gate-activation.js";
import { useGuestsAllowed } from "../bindings/guest-access.js";
import { useDeviceVaults } from "../bindings/vaults.js";
import { FailureNotice } from "../components/FailureNotice.js";
import { IconMark, IconPlus } from "../components/Icons.js";
import { VaultList } from "../components/VaultList.js";
import { firstControl, landFocus } from "../lib/focus.js";
import { GuideTarget } from "../tutorial/registry/react.jsx";
import { useSupportRoute } from "../tutorial/support-context.js";
import { AccountRow } from "./unlock/AccountRow.js";
import { LockFoot } from "./unlock/LockFoot.js";
import { ResetLeftNotice } from "./unlock/ResetLeftNotice.js";

type Props = {
  providers: FederatedProviderSummary[];
  /** A vault was picked and the store has moved to it: show its unlock form. */
  onPicked: () => void;
};

export function VaultsScreen({ providers, onPicked }: Props) {
  useSupportRoute("/unlock");
  // Re-derived when the projects view or the store emits, so a vault sealed
  // a moment ago appears without a reload.
  const vaults = useDeviceVaults();
  const guestsAllowed = useGuestsAllowed();
  const [tab, setTab] = useState<"device" | "signin">("device");
  // With no provider set up (ADR 0232) the tab would open on nothing.
  const canSignIn = providers.length > 0 || !noWayIn();
  const signingIn = canSignIn && tab === "signin";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  // The front door is the first screen a device with several vaults shows, so
  // it lands the keyboard on the first vault that can be opened — Enter opens
  // it, arrows and Tab walk the rest. Sealing lands on the name. The sign-in
  // tab's panel lands its own. Re-land when vaults.length changes after reload.
  // biome-ignore lint/correctness/useExhaustiveDependencies: vaults.length is the paint signal
  useEffect(() => {
    if (tab !== "device") return;
    if (naming) {
      landFocus(nameRef.current);
      return;
    }
    const land = () => landFocus(firstControl(listRef.current));
    if (land()) return;
    const raf = requestAnimationFrame(() => {
      land();
    });
    return () => cancelAnimationFrame(raf);
  }, [tab, naming, vaults.length]);

  function run<T>(task: () => Promise<T>, failure: string): void {
    setError(null);
    setBusy(true);
    void task()
      .then(() => onPicked())
      .catch(() => setError(failure))
      .finally(() => setBusy(false));
  }

  function pick(vault: DeviceVault): void {
    run(() => switchVault(vault.id), "Couldn’t switch vaults. Try again.");
  }

  function seal(): void {
    // No key to share before unlock: the new tomb gets its own seal ceremony.
    run(
      () => sealNewVault(name, { shareKey: false }),
      "Couldn’t create the vault. Try again.",
    );
  }

  return (
    <div className="unlock">
      <div className="unlock__card">
        <ResetLeftNotice />
        <div className="unlock__brand">
          <IconMark className="unlock__mark" size={28} title="open-sesame" />
          <h1 className="visually-hidden">Vaults</h1>
        </div>

        <AccountRow
          disabled={busy}
          onSwitch={() => {
            switchAccount();
            setTab("signin");
          }}
          onSignOut={() => {
            signOut();
            setTab("signin");
          }}
        />

        {canSignIn ? (
          <div
            className="unlock__methods"
            role="tablist"
            aria-label="Vaults or sign in"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === "device"}
              className={
                tab === "device"
                  ? "unlock__method unlock__method--active"
                  : "unlock__method"
              }
              onClick={() => setTab("device")}
            >
              On this device
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "signin"}
              className={
                tab === "signin"
                  ? "unlock__method unlock__method--active"
                  : "unlock__method"
              }
              onClick={() => setTab("signin")}
            >
              Sign in
            </button>
          </div>
        ) : null}

        {signingIn ? (
          <SignInPanel
            placement="secondary"
            providers={providers}
            onSignedIn={() => setTab("device")}
          />
        ) : (
          <div className="vaults" ref={listRef}>
            <GuideTarget id="vaults.list">
              <VaultList vaults={vaults} disabled={busy} onPick={pick} />
            </GuideTarget>

            {guestsAllowed ? (
              <button
                type="button"
                className="unlock__switch"
                disabled={busy}
                onClick={() =>
                  run(
                    () => switchVault(NEW_GUEST_ROAD),
                    "Couldn’t start guest mode. Try again.",
                  )
                }
              >
                Continue as guest
              </button>
            ) : null}

            {naming ? (
              <form
                className="vaults__new"
                onSubmit={(event) => {
                  event.preventDefault();
                  seal();
                }}
              >
                <label htmlFor="vaults-new-name">Create a new vault</label>
                <div className="identifier__row">
                  <input
                    id="vaults-new-name"
                    ref={nameRef}
                    type="text"
                    value={name}
                    placeholder="Name"
                    title="With its own key and storage"
                    autoComplete="off"
                    disabled={busy}
                    onChange={(event) => {
                      setName(event.target.value);
                      setError(null);
                    }}
                  />
                  <button
                    type="submit"
                    className="icon-btn"
                    aria-label="Create vault"
                    title="Create vault"
                    disabled={busy || name.trim().length === 0}
                  >
                    <IconPlus size={16} />
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                className="vault-row__body vault-row__body--road"
                disabled={busy}
                onClick={() => setNaming(true)}
              >
                <span
                  className="vault-row__mark vault-row__mark--guest"
                  aria-hidden="true"
                >
                  <IconPlus size={18} />
                </span>
                <span className="vault-row__text">
                  <span className="vault-row__name">Create a new vault</span>
                  <span className="vault-row__meta">
                    with its own key and storage
                  </span>
                </span>
              </button>
            )}

            <FailureNotice id="vaults:open" title="Vault" message={error} />
          </div>
        )}

        <div className="unlock__foot">
          <LockFoot />
        </div>
      </div>
    </div>
  );
}
