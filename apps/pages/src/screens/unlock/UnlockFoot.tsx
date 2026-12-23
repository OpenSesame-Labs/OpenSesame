/**
 * The unlock form's footer: the roads off it that are not the key.
 *
 * First run offers the way back to a password (ADR 0232). Beside a sealed
 * vault it offers the guest tomb and the question for a key that is forgotten;
 * the sign-in panel and a keyless guest tomb draw neither (AGENTS.md §5).
 */

import type { RefObject } from "react";
import { landFocus } from "../../lib/focus.js";
import { DeadmanSwitchRoad } from "./DeadmanSwitchRoad.js";
import { GuestUnlockSwitch } from "./GuestRoad.js";
import { LockFoot } from "./LockFoot.js";
import { ResetVault } from "./ResetVault.js";

export function UnlockFoot({
  firstRun,
  offerPassword,
  showSignIn,
  showReset,
  guestKeyless,
  busy,
  setError,
  onUsePassword,
  onShowReset,
  canRecover,
  onUseRecovery,
  secretRef,
  onDeleteVault,
}: {
  firstRun: boolean;
  /** First run, sealing with a passkey or PIN: a password is one press back. */
  offerPassword: boolean;
  showSignIn: boolean;
  showReset: boolean;
  guestKeyless: boolean;
  busy: boolean;
  setError: (message: string | null) => void;
  onUsePassword: () => void;
  onShowReset: (open: boolean) => void;
  /** This vault has a recovery key, and the form can take it. */
  canRecover: boolean;
  onUseRecovery: () => void;
  /** The field the recovery key is typed into. */
  secretRef: RefObject<HTMLInputElement | null>;
  onDeleteVault: () => void;
}) {
  function takeRecoveryKey(): void {
    onShowReset(false);
    onUseRecovery();
    // Already on that tab, nothing changes to move the caret.
    requestAnimationFrame(() => landFocus(secretRef.current));
  }
  return (
    <div className="unlock__foot">
      {offerPassword ? (
        <button
          type="button"
          className="unlock__switch"
          onClick={onUsePassword}
        >
          Use a password instead
        </button>
      ) : null}
      {/* Guest tomb beside a sealed vault (GuestRoad.tsx). Not on
            sign-in or a keyless tomb — Unlock resumes that tomb. Allow
            guests is the only gate (AGENTS.md §5). */}
      {!firstRun && !showSignIn ? <DeadmanSwitchRoad /> : null}
      {!firstRun && !showSignIn && !showReset ? (
        <GuestUnlockSwitch
          busy={busy}
          setError={setError}
          hidden={guestKeyless}
        />
      ) : null}
      {!firstRun && !showSignIn ? (
        <ResetVault
          open={showReset}
          onOpen={() => onShowReset(true)}
          onUseRecovery={canRecover ? takeRecoveryKey : undefined}
          onDelete={onDeleteVault}
          onKeep={() => onShowReset(false)}
        />
      ) : null}
      <LockFoot variant="foot" hideReset={showReset} />
    </div>
  );
}
