/**
 * First run where no vault can be made. A new vault is protected by a
 * passkey only (ADR 0180): there is no password or PIN road to offer instead,
 * so the screen says what is true, why, and where the road is. A standing
 * condition with roads out, said in the page as `NoPrimaryNote` is and never
 * sent to the tray; announced, because it arrives after the screen does.
 */

import { type ReactElement, useEffect, useRef } from "react";
import { landFocus } from "../../lib/focus.js";
import { PasskeyHostNote } from "./Notes.js";

type Host = Readonly<{
  ok: boolean;
  reason?: string | undefined;
  fixUrl?: string | null | undefined;
}>;

/** The id the disabled seal action names, so a reader hears why it is disabled. */
export const SEAL_BLOCKED_ID = "unlock:seal-blocked";

export function SealBlockedNote({
  host,
  passkeyOk,
}: {
  host: Host;
  /** False once the browser has said it cannot make a passkey that protects a vault. */
  passkeyOk: boolean;
}): ReactElement {
  const note = useRef<HTMLOutputElement>(null);
  // The screen has no field and no enabled action, so this sentence is the
  // one useful place for the keyboard. It arrives with the browser's answer,
  // after the screen does, and takes focus when it does.
  useEffect(() => {
    landFocus(note.current);
  }, []);
  return (
    <>
      <output
        ref={note}
        id={SEAL_BLOCKED_ID}
        className="note note--warn"
        tabIndex={-1}
      >
        <span>
          A new vault is protected by a passkey only. This browser cannot create
          one {host.ok ? "that can protect a vault" : "on this page"}, and no
          password or PIN can create it instead. No vault has been made on this
          device.
        </span>
      </output>
      {/* The road that fixes the origin, in the host check's own words. */}
      {!host.ok ? <PasskeyHostNote host={host} seals /> : null}
      {host.ok && !passkeyOk ? (
        <p className="door__note">
          Open this app in an up-to-date browser, or on another device, and
          create your vault there.
        </p>
      ) : null}
    </>
  );
}
