/** One explicit check for an active reset. Mail can never initiate a rotation. */
import {
  dismissNotice,
  setStatusNotice,
} from "@opensesame/app-core/lib/notices.js";
import {
  handledKey,
  isHandled,
  markHandled,
} from "@opensesame/app-core/lib/password-reset/handled.js";
import {
  JmapError,
  type JmapFailure,
  type MailFetch,
  readRecentMessages,
} from "@opensesame/app-core/lib/password-reset/jmap.js";
import { adoptLegacyResetEmails } from "@opensesame/app-core/lib/password-reset/legacy-emails.js";
import { connectionOf } from "@opensesame/app-core/lib/password-reset/mailbox-connection.js";
import {
  type ResetLoginRef,
  type ResetMailMessage,
  accountsBoundTo,
  matchResetMail,
  resetMailboxes,
} from "@opensesame/app-core/lib/password-reset-mail.js";
import { vaultStore } from "@opensesame/app-core/lib/vault/store.js";
import type { VaultItem } from "@opensesame/vault-core";

const UNUSABLE_SERVER = "The mail server address could not be used.";

export type ScanDeps = {
  /** The capability's egress, bound to the purpose it declared. */
  fetch: MailFetch;
  now?: () => number;
  items: () => readonly VaultItem[];
  unlocked?: () => boolean;
  active: () => boolean;
};

function readFailure(code: JmapFailure): string {
  switch (code) {
    case "unauthorized":
      return "The mail server refused the login.";
    case "unreachable":
      return "The mail server could not be reached.";
    case "unsupported":
      return "The mail server does not answer JMAP.";
    case "malformed":
      return "The mail server answered in a way that could not be read.";
  }
}

function loginRefs(items: readonly VaultItem[]): ResetLoginRef[] {
  return items.flatMap((item) =>
    item.kind === "account"
      ? [
          {
            id: item.id,
            resetEmailId: item.resetEmailId,
            uris: item.uris.map((entry) => entry.uri),
          },
        ]
      : [],
  );
}

export function createPasswordResetScan(deps: ScanDeps) {
  const now = deps.now ?? Date.now;
  const items = deps.items;
  const unlocked =
    deps.unlocked ?? (() => vaultStore.getSnapshot().status === "unlocked");
  const active = () => unlocked() && deps.active();
  let running = false;

  async function readMailboxes(
    all: readonly VaultItem[],
  ): Promise<ResetMailMessage[]> {
    const since = new Date(now() - 15 * 60_000);
    const messages: ResetMailMessage[] = [];
    for (const mailbox of resetMailboxes(all)) {
      if (!mailbox.readable) continue;
      if (accountsBoundTo(all, mailbox.id).length === 0) continue;
      const item = all.find((entry) => entry.id === mailbox.id);
      const connection = item ? connectionOf(item) : null;
      const noticeId = `password-reset-read:${mailbox.id}`;
      if (!connection) {
        // Shown as readable but not openable: a server edited outside the form.
        setStatusNotice({
          id: noticeId,
          tone: "warn",
          title: "Reset email not read",
          body: `${mailbox.name}: ${UNUSABLE_SERVER}`,
        });
        continue;
      }
      try {
        messages.push(
          ...(await readRecentMessages(connection, deps.fetch, {
            since,
            limit: 5,
          })),
        );
        if (!active()) return [];
        dismissNotice(noticeId);
      } catch (error) {
        if (!active()) return [];
        const code = error instanceof JmapError ? error.code : "unreachable";
        setStatusNotice({
          id: noticeId,
          tone: "warn",
          title: "Reset email not read",
          body: `${mailbox.name}: ${readFailure(code)}`,
        });
      }
    }
    return messages;
  }

  async function act(all: readonly VaultItem[], messages: ResetMailMessage[]) {
    const mailboxes = resetMailboxes(all);
    for (const match of matchResetMail(mailboxes, loginRefs(all), messages)) {
      const key = await handledKey(
        match.itemId,
        match.origin,
        match.messageId ?? "",
      );
      const login = all.find((entry) => entry.id === match.itemId);
      if (!active()) return;
      if (!isHandled("announced", key)) {
        markHandled("announced", key, now());
        setStatusNotice({
          id: `password-reset-mail:${key}`,
          tone: "info",
          title: "Password reset email",
          body: `A reset message for ${login?.name || match.origin} arrived.`,
        });
      }
    }
  }

  async function scan(): Promise<void> {
    if (running || !active()) return;
    running = true;
    try {
      await adoptLegacyResetEmails(vaultStore).catch(() => 0);
      if (!active()) return;
      const all = items();
      await act(all, await readMailboxes(all));
    } finally {
      running = false;
    }
  }

  return { scan };
}
