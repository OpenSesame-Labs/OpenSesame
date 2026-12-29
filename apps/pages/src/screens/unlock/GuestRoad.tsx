import { IconRefresh, IconSignOut } from "../../components/Icons.js";
/**
 * The guest road's placements on the front door and the unlock form.
 *
 * Guest is the most common road in, and it has been lost by accident more
 * than once — by gating it on an Identity API, by withholding it beside an
 * existing vault. Neither is legitimate (AGENTS.md §5): `continueAsGuest`
 * seals a local vault with no service at all, and beside a sealed vault the
 * store runs the guest in its own isolated tomb. The one thing that takes
 * these away is the operator's own "Allow guests" switch in Settings ›
 * Features (`guest-access.ts`), which is on unless somebody turned it
 * off. Every placement reads that switch here, so none can drift from it.
 *
 * One pattern, two placements, both reading the switch. The create screen's
 * link says "Try it without saving". The unlock footer says "Skip to
 * the guest vault" — the same tomb, not a second sign-in phrase. The sign-in
 * panel carries neither: "Use without an account" there leads back to the
 * create screen. A keyless guest tomb does not draw the footer link
 * either; Unlock on that screen already resumes the tomb.
 */

import {
  peekGuestArrival,
  takeGuestArrival,
} from "@opensesame/app-core/lib/ceremony-aliases.js";
import {
  FRESH_GUEST_SIGN_OUT_MESSAGE,
  FRESH_GUEST_STATUS_UNKNOWN_MESSAGE,
  continueAsGuest,
} from "@opensesame/app-core/lib/guest-auth.js";
import {
  dismissNotice,
  setStatusNotice,
} from "@opensesame/app-core/lib/notices.js";
import { signOut } from "@opensesame/app-core/lib/session-exit.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { useGuestsAllowed } from "../../bindings/guest-access.js";
import { landFocus } from "../../lib/focus.js";
import { withUnlockCeremony } from "../../lib/unlock-ceremony-arm.js";
import { useGuideTarget } from "../../tutorial/registry/react.jsx";

type GuestStart = Readonly<{ pending: boolean; failure: string | null }>;

/** The front door's failure notice, whichever of the two raises it. */
export const GUEST_NOTICE_ID = "front-door:guest";

let guestStart: GuestStart = { pending: false, failure: null };
const guestStartListeners = new Set<() => void>();
/** Mounted placements that draw the failure. Busy-only readers do not. */
let failurePlacements = 0;

function subscribeGuestStart(listener: () => void): () => void {
  guestStartListeners.add(listener);
  return () => guestStartListeners.delete(listener);
}

function setGuestStart(next: GuestStart): void {
  guestStart = next;
  for (const listener of guestStartListeners) listener();
}

export function clearGuestFailure(): void {
  if (!guestStart.failure) return;
  dismissNotice(GUEST_NOTICE_ID);
  setGuestStart({ ...guestStart, failure: null });
}

// A refusal is about getting in, so any road that opens the vault retires it.
vaultStore.subscribe(() => {
  if (vaultStore.getSnapshot().status === "unlocked") clearGuestFailure();
});

/**
 * One guest start for every placement. An invite or setup can cover the
 * screen that began it, so the attempt is not that screen's state: coming
 * back finds it still running, or finds why it was refused.
 */
export async function startGuest(): Promise<void> {
  if (guestStart.pending) return;
  clearGuestFailure();
  setGuestStart({ pending: true, failure: null });
  let failure: string | null = null;
  try {
    await withUnlockCeremony(continueAsGuest);
  } catch (caught) {
    // Another road got in first: there is nothing left to refuse.
    if (vaultStore.getSnapshot().status !== "unlocked")
      failure =
        caught instanceof Error ? caught.message : "Guest login failed.";
  }
  setGuestStart({ pending: false, failure });
  // Covered, no placement can draw it, so the tray says it.
  if (failure && failurePlacements === 0)
    setStatusNotice({
      id: GUEST_NOTICE_ID,
      tone: "err",
      title: "Guest",
      body: failure,
    });
}

/** For a placement that draws the failure; see `useUnlockBusy` otherwise. */
export function useGuestStart(): GuestStart {
  useEffect(() => {
    failurePlacements += 1;
    return () => {
      failurePlacements -= 1;
    };
  }, []);
  return useSyncExternalStore(subscribeGuestStart, () => guestStart);
}

/**
 * The unlock form's busy state. A running guest start keeps it busy whatever
 * the form's own ceremonies set, and settling it ends none of theirs.
 */
export function useUnlockBusy() {
  const pending = useSyncExternalStore(
    subscribeGuestStart,
    () => guestStart.pending,
  );
  const [working, setBusy] = useState(false);
  return [pending || working, setBusy] as const;
}

/** With no vault yet: a guest one, gone when it locks. */
export const GUEST_START_LINK = "Try it without saving";

/** Beside a sealed vault: the guest tomb, in the unlock form's footer. */
export const GUEST_VAULT_LINK = "Skip to the guest vault";

/**
 * A `/guest` link (ADR 0140 D12) lands the keyboard on the guest road the
 * screen drew. It waits a frame so the screen's own landing runs first (the
 * front door's first road, the unlock form's key field), then takes the
 * arrival whether or not the road is drawn: with guests off, the link opens
 * the ordinary sign-in screen and nothing else.
 */
function useGuestArrivalFocus(): (node: HTMLButtonElement | null) => void {
  const ref = useRef<HTMLButtonElement | null>(null);
  // The same button is what a tutorial points at (`unlock.guest`, ADR 0166).
  const target = useGuideTarget<HTMLButtonElement>("unlock.guest");
  const bind = useCallback(
    (node: HTMLButtonElement | null) => {
      ref.current = node;
      target(node);
    },
    [target],
  );
  useEffect(() => {
    if (!peekGuestArrival()) return;
    const frame = requestAnimationFrame(() => {
      if (takeGuestArrival()) landFocus(ref.current);
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return bind;
}

/**
 * First run only: the guest link under the create form. It is the one guest
 * placement there, so a `/guest` link lands on it. The words say what a guest
 * vault is for: its items go when it locks, unless a key is added first.
 */
export function GuestSkip({
  busy,
  onGuest,
}: {
  busy: boolean;
  onGuest: () => void;
}) {
  const ref = useGuestArrivalFocus();
  if (!useGuestsAllowed()) return null;
  return (
    <button
      ref={ref}
      type="button"
      className="unlock__switch"
      disabled={busy}
      onClick={onGuest}
    >
      {GUEST_START_LINK}
    </button>
  );
}

/**
 * The unlock form's footer link: whoever holds this device without its key
 * still gets in, as a guest in an isolated tomb, and the sealed vault stays
 * exactly as it is. A guest tomb that enrolled a key keeps the link; a
 * keyless one does not, because Unlock on that screen resumes the tomb.
 */
export function GuestUnlockSwitch({
  busy,
  setError,
  hidden = false,
}: {
  busy: boolean;
  setError: (message: string | null) => void;
  /**
   * Keyless guest tomb: Unlock resumes that tomb, so drawing this link
   * beside it would be a second guest road. The arrival is still taken, so
   * a `/guest` link cannot surface later on another screen.
   */
  hidden?: boolean;
}) {
  const ref = useGuestArrivalFocus();
  const { pending, failure } = useGuestStart();
  useEffect(() => {
    if (pending) setError(null);
    else if (failure) {
      // This placement says it now, so the tray's covered copy goes.
      dismissNotice(GUEST_NOTICE_ID);
      setError(failure);
    }
  }, [pending, failure, setError]);
  if (!useGuestsAllowed() || hidden) return null;
  const recovery =
    failure === FRESH_GUEST_SIGN_OUT_MESSAGE ? (
      <button
        type="button"
        className="icon-btn"
        onClick={() => {
          signOut();
          clearGuestFailure();
          setError(null);
        }}
        aria-label="Sign out"
        title="Sign out"
      >
        <IconSignOut size={17} />
      </button>
    ) : failure === FRESH_GUEST_STATUS_UNKNOWN_MESSAGE ? (
      <button
        type="button"
        className="icon-btn"
        onClick={() => void startGuest()}
        aria-label="Try again"
        title="Try again"
      >
        <IconRefresh size={17} />
      </button>
    ) : null;
  const seat = recovery ? document.querySelector(".gate-notice-seat") : null;
  return (
    <>
      <button
        ref={ref}
        type="button"
        className="unlock__switch"
        disabled={busy}
        onClick={() => void startGuest()}
      >
        {GUEST_VAULT_LINK}
      </button>
      {seat && recovery ? createPortal(recovery, seat) : recovery}
    </>
  );
}
