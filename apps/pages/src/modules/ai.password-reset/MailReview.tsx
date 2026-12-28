import {
  type MailFetch,
  readRecentMessages,
} from "@opensesame/app-core/lib/password-reset/jmap.js";
import { connectionOf } from "@opensesame/app-core/lib/password-reset/mailbox-connection.js";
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
  if (
    !site ||
    !Number.isSafeInteger(since) ||
    since > now ||
    now - since > 120000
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

function bound(mailbox: ResetMailbox, site: string) {
  const state = vaultStore.getSnapshot();
  if (state.status !== "unlocked") return false;
  const accounts = accountsBoundTo(state.items, mailbox.id).filter((account) =>
    account.uris.some(({ uri }) => {
      try {
        return new URL(uri).origin === site;
      } catch {
        return false;
      }
    }),
  );
  return accounts.length === 1;
}

export function uniqueDestination(
  mailbox: ResetMailbox,
  site: string,
  messages: readonly ResetMailMessage[],
) {
  const destinations = new Set<string>();
  for (const message of messages) {
    if (message.mailbox !== mailbox.address) continue;
    const candidates = message.text.match(/https:\/\/[^\s<>"']+/g) ?? [];
    for (const raw of candidates) {
      try {
        const url = new URL(raw);
        if (url.origin !== site || url.username || url.password) continue;
        const matches = matchResetMail(
          [mailbox],
          [{ id: "review", resetEmailId: mailbox.id, uris: [site] }],
          [{ ...message, subject: "", text: raw }],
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
  const request = reviewRequest(fragment, Date.now());
  const item = vaultStore.getSnapshot().items.find((i) => i.id === mailbox.id);
  if (!item || !mailbox.readable) return null;
  const site = request && bound(mailbox, request.site) ? request.site : null;
  async function read(open: boolean) {
    if (!item || busy) return;
    const connection = connectionOf(item);
    if (!connection) return setStatus("Check the saved mail server and login.");
    if (
      open &&
      (!site ||
        !request ||
        fragment !== location.hash ||
        !bound(mailbox, site) ||
        !reviewRequest(fragment, Date.now()))
    )
      return setStatus("Start a new request from the extension.");
    setBusy(true);
    setStatus("Checking mail…");
    try {
      const messages = await readRecentMessages(connection, fetchMail, {
        since: new Date(open && request ? request.since - 1000 : Date.now()),
        limit: open ? 10 : 1,
      });
      const current = vaultStore.getSnapshot();
      if (current.status !== "unlocked" || !current.items.includes(item))
        return;
      if (!open)
        return setStatus("Connected. The server accepted the mail request.");
      if (
        !site ||
        fragment !== location.hash ||
        !reviewRequest(fragment, Date.now()) ||
        !bound(mailbox, site)
      )
        return setStatus("Start a new request from the extension.");
      const url = uniqueDestination(mailbox, site, messages);
      if (!url)
        return setStatus(
          "No single matching reset link yet. Check the inbox or try again.",
        );
      // Remain in the tab opened by the extension. No link in the relay or model.
      location.replace(url);
    } catch {
      setStatus(
        "Could not read mail. Check the server, browser access and sign-in details.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="field-inline">
      <button type="button" disabled={busy} onClick={() => void read(false)}>
        Test connection for {mailbox.address}
      </button>
      {site ? (
        <button type="button" disabled={busy} onClick={() => void read(true)}>
          Open the new reset link for {site} from {mailbox.address}
        </button>
      ) : null}
      <span role="status">{status}</span>
    </div>
  );
}
