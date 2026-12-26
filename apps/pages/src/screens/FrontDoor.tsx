/**
 * The front door — the first screen of a device with no vault (ADR 0115,
 * ADR 0150 §1, ADR 0232 as amended 2026-12-26).
 *
 * A first visitor arrives to do one of two things, and the door offers
 * exactly those, large: **set up your own** vault, or **join a session**
 * somebody shared. Sign-in is a question for a device that holds a vault, so
 * the door does not ask it; once setup has been answered or skipped the
 * vault is sealed with a passkey (ADR 0232's amendment: the passkey is the
 * only seal, and product code refuses a password create, seal or open).
 * Nothing is put in front of the roads
 * (ADR 0090), and the guest road stays one press away as the card's
 * **Try it without saving** (AGENTS.md §5, governed only by the operator's
 * "Allow guests" switch).
 *
 * The title is the wordmark itself, at hero scale: the same slot-reel every
 * gate runs, big enough to be the one authored moment of the screen. Behind
 * the card the cipher dial idles, as it does on every lock-v5 gate.
 *
 * The keyboard lands on the first road; Tab walks to the second, and the
 * guest action sits in the card's corner where a skip always lives. That first
 * road is the lead (`road--lead`, ADR 0221) and says so in its second line:
 * testers met three equal boxes and could not tell which one was for them.
 */

import { clearAuthOutcome } from "@opensesame/app-core/lib/auth-outcome.js";
import {
  FRESH_GUEST_SIGN_OUT_MESSAGE,
  FRESH_GUEST_STATUS_UNKNOWN_MESSAGE,
} from "@opensesame/app-core/lib/guest-auth.js";
import { signOut } from "@opensesame/app-core/lib/session-exit.js";
import { useCallback, useEffect, useRef } from "react";
import { FailureNotice } from "../components/FailureNotice.js";
import { GateTools, RoadButton } from "../components/GateTools.js";
import { IconAuthority } from "../components/Icons.js";
import { GateNoticeSeat } from "../components/Notices.js";
import { StatusMark } from "../components/StatusMark.js";
import { Wordmark } from "../components/Wordmark.js";
import { landFocus } from "../lib/focus.js";
import { useGuideTarget } from "../tutorial/registry/react.jsx";
import { useSupportRoute } from "../tutorial/session.js";
import { RequirementsGate } from "./capabilities/RequirementsGate.js";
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

export function FrontDoor({ onOpenSetup, onOpenJoin }: FrontDoorProps) {
  useSupportRoute("/unlock/door");
  const setupRef = useGuideTarget<HTMLButtonElement>("unlock.setup");
  const firstRoad = useRef<HTMLButtonElement | null>(null);
  // A fresh inline ref is detached with null on every commit, which clears
  // the unlock.setup guide target. Keep one callback for the life of the door.
  const assignSetupRoad = useCallback(
    (element: HTMLButtonElement | null) => {
      firstRoad.current = element;
      setupRef(element);
    },
    [setupRef],
  );
  const { paneRef, cardRef, notesRef, dial } = useIdleDial();
  const { pending: busy, failure: guestFailed } = useGuestStart();

  // The screen owns its landing: the first road, so Enter opens it and Tab
  // walks the rest.
  useEffect(() => {
    landFocus(firstRoad.current);
  }, []);

  function onGuest(): void {
    clearAuthOutcome();
    void startGuest();
  }

  return (
    <div className="unlock unlock--lock-v5 door" ref={paneRef}>
      {dial}
      <div className="unlock__card door__card" ref={cardRef}>
        {/* The anonymous road, in the card's corner where a skip lives
            (AGENTS.md §5). */}
        <GuestSkip busy={busy} onGuest={onGuest} />
        <PendingLinkBanner />
        <PendingImportNote />
        <GateNoticeSeat />
        <GuestFailureAction
          message={guestFailed}
          onRetry={onGuest}
          onClear={clearGuestFailure}
        />
        <header className="door__hero">
          <Wordmark as="h1" className="door__wordmark" fit={HERO_FIT} />
          <p className="door__lede">
            Keep passwords, notes and keys in an encrypted vault.
          </p>
        </header>

        {/* A managed instance's required roots, when this deployment has
            any nobody has accepted yet. Never in front of sign-in. */}
        <RequirementsGate onOpenSetup={onOpenSetup} />

        <fieldset className="door__roads" aria-label="Vault options">
          {/* The name is the road; the second line describes it, so a
              screen reader hears "Set up your own" and then what it takes. */}
          <RoadButton
            ref={assignSetupRoad}
            className="road road--lead"
            descriptionId="door-setup-kind"
            onClick={() => onOpenSetup()}
            name="Set up your own"
            icon={<IconAuthority size={20} />}
            description="Create a new vault on this device."
          />
          <JoinRoadButton onOpen={onOpenJoin} />
          {/* The third road: a vault that begins from a file, held until it
              is sealed (ADR 0188). */}
          <ImportRoadButton />
        </fieldset>
        <p className="door__keys">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> Move
          </span>
          <span>
            <kbd>Enter</kbd> Select
          </span>
        </p>
        <div className="door__theme">
          <GateTools supportFirst />
        </div>
        <div
          className="first-visit-host"
          data-first-visit-offer
          data-first-visit-return="unlock.setup"
        />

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
