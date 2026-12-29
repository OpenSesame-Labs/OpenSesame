import {
  type MailFetch,
  readRecentMessages,
} from "@opensesame/app-core/lib/password-reset/jmap.js";
import { connectionOf } from "@opensesame/app-core/lib/password-reset/mailbox-connection.js";
import {
  subscribeVaultResetRuns,
  vaultResetRunFor,
} from "@opensesame/app-core/lib/password-reset/vault-run-tracker.js";
import {
  type ResetMailMessage,
  type ResetMailbox,
  accountsBoundTo,
  matchResetMail,
  resetMailboxes,
} from "@opensesame/app-core/lib/password-reset-mail.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { useEffect, useRef, useState } from "react";
import type { DeviceRequest } from "../../sections/vault/DeviceReset.js";
import { MailAction } from "./MailAction.js";

// A fragment can request a review, never authorize a read. Resolve the site
// again against the unlocked vault before and after the provider request.
export function reviewRequest(fragment: string, now: number) {
  const query = new URLSearchParams(fragment.slice(1));
  const site = query.get("site");
  const since = Number(query.get("since") ?? NaN);
  const reviewed = Number(query.get("reviewed") ?? since);
  if (
    !site ||
    !Number.isSafeInteger(since) ||
    !Number.isSafeInteger(reviewed) ||
    reviewed > now ||
    since > reviewed ||
    now - reviewed > 120000
  )
    return null;
  return originOf(site) === site ? { site, since } : null;
}

function originOf(uri: string) {
  try {
    const u = new URL(uri.includes("://") ? uri : `https://${uri}`);
    return u.protocol === "https:" && !u.username && !u.password
      ? u.origin
      : null;
  } catch {
    return null;
  }
}

function activeRun(
  mailbox: ResetMailbox,
  site: string,
  device?: DeviceRequest,
) {
  const state = vaultStore.getSnapshot();
  if (state.status !== "unlocked") return null;
  const accounts = accountsBoundTo(state.items, mailbox.id).filter((a) =>
    a.uris.some((u) => originOf(u.uri) === site),
  );
  const account = accounts[0];
  if (!account || accounts.length !== 1) return null;
  // The device guide owns this visit. It ends on collapse or unmount and
  // never creates, resumes or replaces a Host rotation.
  if (device) {
    if (
      device.accountId !== account.id ||
      device.mailboxId !== mailbox.id ||
      device.site !== site ||
      !Number.isSafeInteger(device.since) ||
      !Number.isFinite(new Date(device.since).getTime())
    )
      return null;
    return {
      runId: device,
      itemId: account.id,
      scope: state.tomb,
      startedAt: new Date(device.since).toISOString(),
    };
  }
  const run = vaultResetRunFor(state.tomb, account.id);
  return run?.runId &&
    (run.phase === "in-progress" || run.phase === "needs-you")
    ? run
    : null;
}

export function hasSingleMatch(
  mailbox: ResetMailbox,
  site: string,
  messages: readonly ResetMailMessage[],
) {
  let count = 0;
  for (const message of messages) {
    if (message.mailbox !== mailbox.address) continue;
    const links = /https:\/\/[^\s<>"']+/g;
    const candidates = message.text.match(links) ?? [];
    const subject = message.subject.replace(links, " ");
    const context = message.text.replace(links, " ");
    for (const raw of candidates) {
      try {
        const url = new URL(raw.replace(/[),.;]+$/, ""));
        if (url.origin !== site || url.username || url.password) continue;
        const matches = matchResetMail(
          [mailbox],
          [{ id: "review", resetEmailId: mailbox.id, uris: [site] }],
          [{ ...message, subject, text: `${context} ${url.href}` }],
        );
        if (matches.length) count += 1;
      } catch {
        /* Ignore malformed text. */
      }
    }
  }
  return count === 1;
}

type Props = {
  mailbox: ResetMailbox;
  fetchMail: MailFetch;
  device?: DeviceRequest;
};

export function MailReview({ mailbox, fetchMail, device }: Props) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [fragment, setFragment] = useState(location.hash);
  useEffect(() => {
    const update = () => setFragment(location.hash);
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  const [, refresh] = useState(0);
  useEffect(() => subscribeVaultResetRuns(() => refresh((v) => v + 1)), []);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const request = device ?? reviewRequest(fragment, Date.now());
  const item = vaultStore.getSnapshot().items.find((i) => i.id === mailbox.id);
  if (!item || !mailbox.readable) return null;
  const run = request && activeRun(mailbox, request.site, device);
  if (device && !run) return null;
  if (!request || !run) return reviewButtons(mailbox);
  const { site } = request;
  const since = Math.max(request.since, Date.parse(run.startedAt));
  const { runId, itemId, scope } = run;
  const active = () => {
    const r = activeRun(mailbox, site, device);
    return (
      r?.runId === runId &&
      r?.itemId === itemId &&
      r?.scope === scope &&
      vaultStore.getSnapshot().items.includes(item) &&
      mounted.current &&
      (device
        ? Date.now() >= device.since &&
          Date.now() - device.since <= 120000 &&
          document.visibilityState === "visible"
        : fragment === location.hash && !!reviewRequest(fragment, Date.now()))
    );
  };
  async function read() {
    if (!item || busy) return;
    if (!active())
      return device
        ? setStatus("Visit the site again or check your inbox.")
        : setFragment("");
    const connection = connectionOf(item);
    if (!connection) return setStatus("Check the saved mail server and login.");
    setBusy(true);
    setStatus("Checking mail…");
    try {
      const messages = await readRecentMessages(
        connection,
        (url, init) => {
          if (!active()) throw Error("Reset ended");
          return fetchMail(url, init);
        },
        { since: new Date(since - 1000), limit: 10 },
      );
      if (!active()) return;
      setStatus(
        hasSingleMatch(mailbox, site, messages)
          ? "Possible match. Check the sender and account in your inbox before continuing."
          : "No single match. Check your inbox or try again.",
      );
    } catch {
      setStatus(
        "Could not read mail. Check your active reset and server settings.",
      );
    } finally {
      setBusy(false);
    }
  }
  // Reuse the focused review button across the hash change.
  return [
    <MailAction
      label={`Check ${mailbox.address} for a reset at ${site}`}
      key={site}
      disabled={busy}
      onClick={() => void read()}
    />,
    <span key="status" role="status">
      {status}
    </span>,
  ];
}

function reviewButtons(mailbox: ResetMailbox) {
  const sites = new Set(
    accountsBoundTo(vaultStore.getSnapshot().items, mailbox.id)
      .flatMap((a) => a.uris.map((u) => originOf(u.uri)))
      .filter((site) => site && activeRun(mailbox, site)),
  );
  return Array.from(
    sites,
    (site) =>
      site && (
        <MailAction
          label={`Review reset for ${site}`}
          key={site}
          onClick={() => {
            const active = activeRun(mailbox, site);
            if (!active) return;
            location.hash = new URLSearchParams({
              site,
              reviewed: String(Date.now()),
              since: String(Date.parse(active.startedAt)),
            }).toString();
          }}
        />
      ),
  );
}

export function ConnectedReview({
  device,
  fetchMail,
}: {
  device: DeviceRequest;
  fetchMail: MailFetch;
}) {
  const mailbox = resetMailboxes(vaultStore.getSnapshot().items).find(
    (entry) => entry.id === device.mailboxId,
  );
  return mailbox ? (
    <MailReview mailbox={mailbox} device={device} fetchMail={fetchMail} />
  ) : null;
}
