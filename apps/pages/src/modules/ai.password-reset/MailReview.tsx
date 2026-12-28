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
} from "@opensesame/app-core/lib/password-reset-mail.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import { useEffect, useState } from "react";

// A fragment can request a review, never authorize a read. Resolve the site
// again against the unlocked vault before and after the provider request.
export function reviewRequest(fragment: string, now: number) {
  const query = new URLSearchParams(fragment.slice(1));
  const site = query.get("site");
  const since = Number(query.get("since"));
  const reviewed = Number(query.get("reviewed") ?? since);
  if (
    !site ||
    !Number.isSafeInteger(since) ||
    !Number.isSafeInteger(reviewed) ||
    reviewed > now ||
    since > reviewed ||
    reviewed - since > 120000 ||
    now - reviewed > 120000
  )
    return null;
  try {
    const url = new URL(site);
    return url.protocol === "https:" && url.origin === site
      ? { site, since }
      : null;
  } catch {
    return null;
  }
}

function originOf(uri: string) {
  try {
    const u = new URL(uri.includes("://") ? uri : "https://" + uri);
    return u.protocol === "https:" && !u.username && !u.password
      ? u.origin
      : null;
  } catch {
    return null;
  }
}

function activeRun(mailbox: ResetMailbox, site: string) {
  const state = vaultStore.getSnapshot();
  if (state.status !== "unlocked") return null;
  const accounts = accountsBoundTo(state.items, mailbox.id).filter((a) =>
    a.uris.some((u) => originOf(u.uri) === site),
  );
  const account = accounts[0];
  if (!account || accounts.length !== 1) return null;
  const run = vaultResetRunFor(state.tomb, account.id);
  return run?.runId &&
    (run.phase === "in-progress" || run.phase === "needs-you")
    ? run
    : null;
}

export function uniqueDestination(
  mailbox: ResetMailbox,
  site: string,
  messages: readonly ResetMailMessage[],
) {
  const destinations = new Set<string>();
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
        if (matches.length) destinations.add(url.href);
      } catch {
        /* Ignore malformed text. */
      }
    }
  }
  return destinations.size === 1 ? [...destinations][0] : undefined;
}

export function MailReview({
  mailbox,
  fetchMail,
}: {
  mailbox: ResetMailbox;
  fetchMail: MailFetch;
}) {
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
  const request = reviewRequest(fragment, Date.now());
  const item = vaultStore.getSnapshot().items.find((i) => i.id === mailbox.id);
  if (!item || !mailbox.readable) return null;
  const run = request && activeRun(mailbox, request.site);
  if (!request || !run) return reviewButtons(mailbox);
  const { site } = request;
  const since = Math.max(request.since, Date.parse(run.startedAt));
  const { runId, itemId, scope } = run;
  const active = () => {
    const r = activeRun(mailbox, site);
    return (
      r?.runId === runId &&
      r?.itemId === itemId &&
      r?.scope === scope &&
      vaultStore.getSnapshot().items.includes(item) &&
      fragment === location.hash &&
      !!reviewRequest(fragment, Date.now())
    );
  };
  async function read() {
    if (!item || busy) return;
    if (!active()) return setFragment("");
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
      const url = uniqueDestination(mailbox, site, messages);
      if (!url)
        return setStatus(
          "No single matching reset link yet. Check the inbox or try again.",
        );
      location.replace(url);
    } catch {
      setStatus(
        "Could not read mail. Check your active reset and server settings.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="field-inline">
      <button type="button" disabled={busy} onClick={() => void read()}>
        Open the new reset link for {site} from {mailbox.address}
      </button>
      <span role="status">{status}</span>
    </div>
  );
}

function reviewButtons(mailbox: ResetMailbox) {
  const sites = new Set(
    accountsBoundTo(vaultStore.getSnapshot().items, mailbox.id)
      .flatMap((a) => a.uris.map((u) => originOf(u.uri)))
      .filter((site) => site && activeRun(mailbox, site)),
  );
  return (
    <>
      {Array.from(
        sites,
        (site) =>
          site && (
            <button
              type="button"
              key={site}
              onClick={() => {
                const active = activeRun(mailbox, site);
                if (!active) return;
                const now = Date.now();
                const start = Date.parse(active.startedAt);
                location.hash = new URLSearchParams({
                  site,
                  reviewed: String(now),
                  since: String(Math.max(now - 119000, start)),
                }).toString();
              }}
            >
              Review reset for {site}
            </button>
          ),
      )}
    </>
  );
}
