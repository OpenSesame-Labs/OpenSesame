/**
 * The first screen of a device with no vault: create one, on this page
 * (ADR 0231, amending ADR 0115 and ADR 0150 §1).
 *
 * It used to be a choice of roads, and the vault was four screens behind the
 * first of them. A first-time tester never got there. So the page is the form
 * itself: a password, the same again, one button. Everything else a person
 * may have come for is a quiet link under it — the guest road (AGENTS.md §5,
 * governed only by the operator's "Allow guests" switch), a file to import, a
 * session to join, a passkey or PIN instead of a password, the setup choices,
 * and sign-in where a provider has been configured. Nothing is put in front
 * of the form (ADR 0090).
 *
 * The keyboard lands in the password field.
 */

import { clearAuthOutcome } from "@opensesame/app-core/lib/auth-outcome.js";
import {
  FRESH_GUEST_SIGN_OUT_MESSAGE,
  FRESH_GUEST_STATUS_UNKNOWN_MESSAGE,
} from "@opensesame/app-core/lib/guest-auth.js";
import { signOut } from "@opensesame/app-core/lib/session-exit.js";
import { useEffect, useRef, useState } from "react";
import { FailureNotice } from "../components/FailureNotice.js";
import { GateTools } from "../components/GateTools.js";
import { GateNoticeSeat } from "../components/Notices.js";
import { StatusMark } from "../components/StatusMark.js";
import { Wordmark } from "../components/Wordmark.js";
import { landFocus } from "../lib/focus.js";
import { useGuideTarget } from "../tutorial/registry/react.jsx";
import { useSupportRoute } from "../tutorial/session.js";
import { RequirementsGate } from "./capabilities/RequirementsGate.js";
import { CreateVaultForm } from "./door/CreateVaultForm.js";
import { JoinRoadButton } from "./join/JoinRoad.js";
import {
  GUEST_NOTICE_ID,
  GuestSkip,
  clearGuestFailure,
  startGuest,
  useGuestStart,
} from "./unlock/GuestRoad.js";
import { useIdleDial } from "./unlock/IdleDial.js";
import { ImportRoadButton, PendingImportNote } from "./unlock/ImportRoad.js";
import { PendingLinkBanner } from "./unlock/PendingLinkBanner.js";
import { ReleaseNotes } from "./unlock/ReleaseNotes.js";
import "./unlock.css";
import "./door.css";

/** The door's hero: fitted to the card, at most 90px of em (DESIGN.md § Mark). */
const HERO_FIT = { max: 90 };

interface FrontDoorProps {
  /** The operator ceremony — every tab of it optional (ADR 0114). `join`
   *  lands on a managed instance's required roots to accept. */
  onOpenSetup: (join?: boolean) => void;
  /** Join a session: a live one browser to browser (ADR 0150), or a Host's. */
  onOpenJoin: () => void;
  /** Seal the vault with a passkey or a PIN instead of a password. */
  onUseDeviceKey: () => void;
  /** Sign in first. Absent where no provider is configured. */
  onSignIn?: (() => void) | undefined;
}

function GuestFailureAction({
  message,
  onRetry,
  onClear,
}: {
  message: string | null;
  onRetry: () => void;
  onClear: () => void;
}) {
  return message ? (
    <div className="door__guest-action">
      <StatusMark tone="err" label={message} />
      {message === FRESH_GUEST_SIGN_OUT_MESSAGE ? (
        <button
          type="button"
          className="unlock__switch"
          onClick={() => {
            signOut();
            onClear();
          }}
        >
          Sign out
        </button>
      ) : null}
      {message === FRESH_GUEST_STATUS_UNKNOWN_MESSAGE ? (
        <button type="button" className="unlock__switch" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  ) : null;
}

export function FrontDoor({
  onOpenSetup,
  onOpenJoin,
  onUseDeviceKey,
  onSignIn,
}: FrontDoorProps) {
  useSupportRoute("/unlock/door");
  const setupRef = useGuideTarget<HTMLButtonElement>("unlock.setup");
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const { paneRef, cardRef, notesRef, dial } = useIdleDial();
  const { pending: guestBusy, failure: guestFailed } = useGuestStart();
  const [creating, setCreating] = useState(false);

  // The screen owns its landing: the field the page is about.
  useEffect(() => {
    landFocus(passwordRef.current);
  }, []);

  function onGuest(): void {
    clearAuthOutcome();
    void startGuest();
  }

  return (
    <div className="unlock unlock--lock-v5 door" ref={paneRef}>
      {dial}
      <div className="unlock__card door__card" ref={cardRef}>
        <PendingLinkBanner />
        <GateNoticeSeat />
        <GuestFailureAction
          message={guestFailed}
          onRetry={onGuest}
          onClear={clearGuestFailure}
        />
        <header className="door__hero">
          <Wordmark className="door__wordmark" fit={HERO_FIT} />
          <h1 className="door__title" id="door-title">
            Create your vault
          </h1>
          <p className="door__lede">
            Choose a password. It locks everything you keep here. You don’t need
            an account or an email.
          </p>
        </header>

        {/* A managed instance's required roots, when this deployment has
            any nobody has accepted yet. Never in front of the form. */}
        <RequirementsGate onOpenSetup={onOpenSetup} />
        {/* A file chosen here waits for the vault it is for (ADR 0188). */}
        <PendingImportNote />

        <CreateVaultForm
          passwordRef={passwordRef}
          disabled={guestBusy}
          onBusy={setCreating}
        />

        <fieldset
          className="door__links"
          aria-label="Other ways to start"
          disabled={creating}
        >
          <GuestSkip busy={guestBusy} onGuest={onGuest} />
          <ImportRoadButton />
          <JoinRoadButton variant="foot" onOpen={onOpenJoin} />
          <button
            type="button"
            className="unlock__switch"
            onClick={onUseDeviceKey}
          >
            Use a passkey or PIN instead
          </button>
          {onSignIn ? (
            <button type="button" className="unlock__switch" onClick={onSignIn}>
              Sign in instead
            </button>
          ) : null}
          <button
            ref={setupRef}
            type="button"
            className="unlock__switch"
            onClick={() => onOpenSetup()}
          >
            Choose features first
          </button>
        </fieldset>
        <div className="door__theme">
          <GateTools supportFirst />
        </div>

        <FailureNotice
          id={GUEST_NOTICE_ID}
          title="Guest"
          message={guestFailed}
        />
      </div>
      <ReleaseNotes ref={notesRef} />
    </div>
  );
}
