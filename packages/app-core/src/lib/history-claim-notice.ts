/**
 * Guest-claim bell copy. History backups no longer mint a second account.
 */

import { setStatusNotice } from "./notices.js";

const GUEST_NOTICE_TITLE = "Claim this guest session";
const GUEST_NOTICE_BODY =
  "You skipped registered sign-in. Sign in with a trusted account to attach it to this principal — the id stays the same.";

export { GUEST_NOTICE_BODY, GUEST_NOTICE_TITLE };

/** Said out loud, never silent: no session survived on this device, so this sign-in stands on a principal created for it just now. */
export function announceMintedIdentity(): void {
  setStatusNotice({
    id: "federated.new-identity",
    tone: "info",
    title: "New OpenSesame identity",
    body: "We created a new identity because you weren’t signed in here. Already have a vault on this device? Unlock it and link this sign-in there.",
  });
}
