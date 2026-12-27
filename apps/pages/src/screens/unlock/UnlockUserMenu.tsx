/**
 * Who is unlocking, as a dropdown beside the Unlock / Sign in title.
 *
 * The trigger names the account for the vault about to unlock — the guest
 * slug (`guest-N`) when the last lock was guest, the federated claimer on
 * personal/project, else the vault label. A leftover Google session must
 * not label a guest unlock.
 * The menu lists every vault on this device, Sign in (to swap identity), and
 * Sign out.
 */

import type { Account } from "@opensesame/app-core/lib/account.js";
import { isGuestVaultId } from "@opensesame/app-core/lib/guest-vault-id.js";
import { guestVaultLabel } from "@opensesame/app-core/lib/local-guest.js";
import {
  signOut,
  switchAccount,
} from "@opensesame/app-core/lib/session-exit.js";
import type { DeviceVault } from "@opensesame/app-core/lib/vaults.js";
import { GUEST_TOMB } from "@opensesame/app-core/lib/vfs.js";
import { useLayoutEffect, useRef, useState } from "react";
import { useAccount } from "../../bindings/account.js";
import { useDeviceVaults } from "../../bindings/vaults.js";
import {
  IconCheck,
  IconChevronRight,
  IconUser,
} from "../../components/Icons.js";
import { useGuideTarget } from "../../tutorial/registry/react.jsx";
import { brandFor } from "./ProviderBrand.js";
/** Label for the unlock trigger: follows the vault being unlocked, not a stale claim. */
export function unlockAccountLabel(
  currentVaultId: string,
  account: Account | null,
  vaultLabel: string | undefined,
): string {
  if (currentVaultId === GUEST_TOMB) {
    return guestVaultLabel();
  }
  if (isGuestVaultId(currentVaultId)) return vaultLabel ?? "guest";
  // Federated / brokered identity for this durable vault only — never a
  // provisional guest principal left over from another road.
  if (account && !account.guest) return account.name;
  return vaultLabel ?? "personal";
}

type Props = {
  disabled?: boolean;
  currentVaultId: string;
  signingIn: boolean;
  /** Offer a way back to the device vault list (ADR 0089). */
  showAllVaults?: boolean;
  onOpenVaults?: () => void;
  onSignIn: () => void;
  onUnlock: () => void;
  onPickVault: (vault: DeviceVault) => void;
};

export function UnlockUserMenu({
  disabled,
  currentVaultId,
  signingIn,
  showAllVaults = false,
  onOpenVaults,
  onSignIn,
  onUnlock,
  onPickVault,
}: Props) {
  const account = useAccount();
  const vaults = useDeviceVaults();
  const current = vaults.find((vault) => vault.id === currentVaultId);
  const [edge, setEdge] = useState<"first" | "last" | null>(null);
  const open = edge !== null;
  const root = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!edge) return;
    const items =
      root.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
    if (items) items[edge === "first" ? 0 : items.length - 1]?.focus();
  }, [edge]);
  const ref = useGuideTarget<HTMLButtonElement>("unlock.account");
  const label = unlockAccountLabel(currentVaultId, account, current?.label);
  const showAccount =
    !isGuestVaultId(currentVaultId) && account !== null && !account.guest;
  const brand =
    showAccount && account.providerId ? brandFor(account.providerId) : null;

  function close(): void {
    setEdge(null);
    root.current?.querySelector("button")?.focus();
  }

  return (
    <section
      className="unlock-user"
      aria-label="Vault account"
      ref={root}
      onBlur={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          setEdge(null);
      }}
    >
      <button
        ref={ref}
        type="button"
        className="unlock-user__trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Signed in as ${label}`}
        disabled={disabled}
        onClick={() => setEdge(open ? null : "first")}
        onKeyDown={(event) => {
          if (
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.nativeEvent.isComposing
          )
            return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setEdge(event.key === "ArrowUp" ? "last" : "first");
          } else if (event.key === "Escape" && open) {
            event.preventDefault();
            close();
          }
        }}
      >
        <span className="unlock-user__mark" aria-hidden="true">
          {brand ? <brand.Icon size={14} /> : <IconUser size={14} />}
        </span>
        <span className="unlock-user__name">{label}</span>
        <IconChevronRight size={12} className="unlock-user__caret" />
      </button>
      {open ? (
        <Menu
          account={account}
          showWho={showAccount}
          brand={brand}
          vaults={vaults}
          currentVaultId={currentVaultId}
          signingIn={signingIn}
          showAllVaults={showAllVaults}
          onOpenVaults={onOpenVaults}
          onClose={close}
          onSignIn={onSignIn}
          onUnlock={onUnlock}
          onPickVault={onPickVault}
        />
      ) : null}
    </section>
  );
}

type MenuProps = {
  account: ReturnType<typeof useAccount>;
  /** Federated claimer header — never a provisional guest principal. */
  showWho: boolean;
  brand: ReturnType<typeof brandFor>;
  vaults: DeviceVault[];
  currentVaultId: string;
  signingIn: boolean;
  showAllVaults: boolean;
  onOpenVaults: (() => void) | undefined;
  onClose: () => void;
  onSignIn: () => void;
  onUnlock: () => void;
  onPickVault: (vault: DeviceVault) => void;
};

function Menu({
  account,
  showWho,
  brand,
  vaults,
  currentVaultId,
  signingIn,
  showAllVaults,
  onOpenVaults,
  onClose,
  onSignIn,
  onUnlock,
  onPickVault,
}: MenuProps) {
  return (
    <>
      <div
        className="account-switcher__backdrop"
        aria-hidden="true"
        onClick={onClose}
      />
      <div
        className="account-switcher__menu"
        role="menu"
        aria-label="Users on this device"
        onKeyDown={(event) => {
          if (
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.nativeEvent.isComposing
          )
            return;
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
            return;
          }
          const items = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>(
              '[role="menuitem"]',
            ),
          );
          const at = items.findIndex((item) => item === document.activeElement);
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? items.length - 1
                : event.key === "ArrowDown"
                  ? (at + 1) % items.length
                  : event.key === "ArrowUp"
                    ? (at + items.length - 1) % items.length
                    : null;
          if (next === null) return;
          event.preventDefault();
          event.stopPropagation();
          items[next]?.focus();
        }}
      >
        {showWho && account ? (
          <div className="account-switcher__who">
            <span className="who__mark" aria-hidden="true">
              {brand ? <brand.Icon size={16} /> : <IconUser size={16} />}
            </span>
            <span className="who__body">
              <span className="who__name">{account.name}</span>
              <span className="who__sub">{account.detail}</span>
            </span>
          </div>
        ) : null}
        <p className="account-switcher__label">On this device</p>
        {vaults.map((vault) => {
          const active = vault.id === currentVaultId && !signingIn;
          return (
            <button
              key={vault.id}
              type="button"
              role="menuitem"
              className={`account-switcher__item${active ? " is-active" : ""}`}
              aria-current={active ? "true" : undefined}
              onClick={() => {
                onClose();
                if (vault.id === currentVaultId) onUnlock();
                else onPickVault(vault);
              }}
            >
              <span className="account-switcher__item-name">{vault.label}</span>
              {active ? <IconCheck size={14} /> : null}
            </button>
          );
        })}
        {showAllVaults && onOpenVaults ? (
          <button
            type="button"
            role="menuitem"
            className="account-switcher__item"
            onClick={() => {
              onClose();
              onOpenVaults();
            }}
          >
            <span className="account-switcher__item-name">All vaults</span>
          </button>
        ) : null}
        <div className="account-switcher__exits">
          <button
            type="button"
            role="menuitem"
            className="account-switcher__exit"
            onClick={() => {
              onClose();
              if (account) switchAccount();
              onSignIn();
            }}
          >
            <IconUser size={14} />
            Sign in
          </button>
          {account ? (
            <button
              type="button"
              role="menuitem"
              className="account-switcher__exit"
              onClick={() => {
                onClose();
                signOut();
                onSignIn();
              }}
            >
              Sign out
            </button>
          ) : null}
        </div>
      </div>
    </>
  );
}
