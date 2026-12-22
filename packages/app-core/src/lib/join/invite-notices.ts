/** What the tray says about invites while no join screen can say it. */

import { dismissNotice, setStatusNotice } from "../notices.js";

const WAITING = "join.invite-waiting";
const JOINED = "join.invite-joined";
const REFUSED = "join.invite-refused";

export function announceWaitingInvite(): void {
  setStatusNotice({
    id: WAITING,
    tone: "info",
    title: "An invite is waiting",
    body: "To join with it, lock the vault or close the join that is open.",
    // The invite is held in memory, so a reload must not bring this back.
    transient: true,
  });
}

export function dismissWaitingInvite(): void {
  dismissNotice(WAITING);
}

/** The vault opened over the join, so the screen could not say how it ended. */
export function announceInviteOutcome(accepted: boolean): void {
  setStatusNotice(
    accepted
      ? {
          id: JOINED,
          tone: "info",
          title: "You joined",
          body: "The endpoint accepted your invite.",
        }
      : {
          id: REFUSED,
          tone: "err",
          title: "An invite did not open",
          body: "It cannot be used again. Ask the sender for a new one.",
        },
  );
}

/** Signing out: how an invite ended is not the next person's to read. */
export function dismissInviteOutcomes(): void {
  dismissNotice(JOINED);
  dismissNotice(REFUSED);
}
