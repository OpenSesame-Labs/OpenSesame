/**
 * The surrogate proxy's recent tripwires, newest first: which event, when,
 * and about what. The daemon never sends a surrogate or a credential here,
 * and the reader drops a subject that looks like one anyway
 * (`lib/plugins/wire.ts`); a summary is never read at all.
 */

import type { PluginNotice } from "@opensesame/app-core/lib/plugins/wire.js";

const alerts = new Map([
  ["surrogate.wrong_host", "Request sent to the wrong site"],
  ["surrogate.misdirected", "Request sent to the wrong site"],
  ["surrogate.cleartext", "Connection wasn’t secure"],
  ["surrogate.expired", "Access expired"],
  ["surrogate.revoked", "Access was revoked"],
  ["surrogate.foreign_caller", "Another app tried to use this access"],
  ["surrogate.misplaced", "Sign-in details in the wrong place"],
  ["surrogate.honey_token", "Someone tried to use a decoy key"],
  ["surrogate.out_of_scope", "Action outside the allowed permissions"],
  ["surrogate.replayed", "Sign-in details used twice"],
  ["surrogate.absent", "Missing sign-in details"],
  ["surrogate.ambiguous", "Multiple sets of sign-in details"],
  ["surrogate.unknown", "Unrecognized sign-in details"],
  ["surrogate.unsupported", "Unsupported sign-in request"],
]);

function when(at: string): string {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? at : date.toLocaleString();
}

export function TripwireList({
  notices,
}: {
  notices: readonly PluginNotice[];
}) {
  if (notices.length === 0) return null;
  const repeats = new Map<string, number>();
  return (
    <ul className="plugin-tile__tripwires" aria-label="Recent alerts">
      {notices.map((notice) => {
        const id = JSON.stringify([notice.at, notice.event, notice.subject]);
        const count = repeats.get(id) ?? 0;
        repeats.set(id, count + 1);
        return (
          <li key={`${id}-${count}`} className="plugin-tile__tripwire">
            <span className="plugin-tile__event">
              {alerts.get(notice.event) ?? "Access alert"}
            </span>
            <time dateTime={notice.at}>{when(notice.at)}</time>
            {notice.subject ? (
              <span className="plugin-tile__subject">{notice.subject}</span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
