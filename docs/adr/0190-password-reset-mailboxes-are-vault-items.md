# ADR 0190 — Password reset: mailboxes are vault items, read in the browser, bound by id

- **Status:** Accepted (mailboxes, binding and the in-browser JMAP reader built and tested; the Host-side reset ceremony is not built — see *What this does not do*)
- **Date:** 2026-10-11
- **Uses:** [ADR 0076](0076-autonomous-web-login-rotation.md) (the agent orchestrates, deterministic tools hold secrets), [ADR 0087](0087-vault-item-type-plugins.md) (item types are manifests), [ADR 0130](0130-operator-controlled-capability-composition.md) (optional capabilities), [ADR 0149](0149-nothing-stored-in-the-clear.md) (nothing stored in the clear), [ADR 0157](0157-logs-and-events-carry-no-secrets.md) (no secrets in logs or events), [ADR 0158](0158-settings-rows-act-or-are-absent.md) (a row acts or is absent), [ADR 0163](0163-failures-live-in-the-tray.md) (failures live in the tray), [ADR 0187](0187-trusted-circle-quorum-sharing.md) (a capability that keeps records as typed items)
- **Related:** the `ai.password-reset` capability and the model plane ([ADR 0083](0083-browser-plane-inference-fallback.md))

## Context

`ai.password-reset` first shipped as a list of bare addresses in a device
key (`password-reset-mail.v1`), a per-login `resetEmailId` pointing into that
list, and a once-a-minute scan whose message reader was a seam nothing
installed. Three things were wrong with it, and a person asking for "smart
password reset" would have met all three:

1. **A mailbox was only an address.** There was nowhere to say where the mail
   is or how to log in to it, so nothing could ever read it. The list was also
   outside the vault: not synced, not shared, not trashed, not sealed with the
   vault, and invisible to the item editor's own conventions.
2. **Nothing read mail.** The repository has no mail client in either plane.
3. **The hand-off did not start anything.** The scan posted
   `POST /api/v1/rotations {web_login_origin, execute_now}`. For a web login
   that route queues a job and answers `202`; `execute_now` is honoured only
   for a connection target (`crates/gateway/src/routes/rotation.rs`), and no
   consumer runs the queued job. The only route that starts a web-login run now
   is the attended one, which refuses a browser grant.

The item type for a mailbox already exists: `email-account`, in the
item-type marketplace, with an address, a username, a password, an incoming
server with a protocol and a security choice, and an outgoing server.

## Decision

### 1. A reset mailbox is an `email-account` vault item

Zero, one or many per vault. The address is all a mailbox needs. The server and
the login (the type's own fields) are the *advanced* part, drawn only when
asked for and needed only to have the app read the mailbox. The password is the
item's concealed field; it appears in no list, label, notice or error
(`ResetMailbox` has no field to hold it), and an edit that leaves it blank
keeps the one saved.

The capability brings the type the way Trusted contacts brings its two
(ADR 0187): `marketplace/item-types/optional/email-account.json` stays the one
source, `scripts/emit-reset-mail-types.mjs` embeds it as
`password-reset/mail-type.generated.ts`, a freshness test holds the two
together, and `ensureResetMailType` installs it into the open vault on first
write. The capability declares no egress for item types, so the marketplace
road is not available to it, and a vault that already has the type is not
rewritten.

A mailbox is therefore an ordinary item: it syncs end to end encrypted, goes
to the trash, is covered by the at-rest seal, and can be edited in the vault
like any other. The old key list is adopted once into items **under the same
ids** (`adoptLegacyResetEmails`), so a login already bound to one stays bound,
and is then dropped.

### 2. A login binds one by its item id

`AccountItem.resetEmailId` is unchanged in shape and now holds the mailbox
item's id. The account editor's *Reset email* field lists the vault's mailboxes
and is drawn only while the capability is approved and the vault has one (or
the login names one that is gone, so it can be cleared). Renaming a mailbox or
changing its server leaves a login bound; a mailbox in the trash simply reads
as *None*. A shared copy of a login still leaves the binding behind.

The Settings row for a mailbox offers *Remove* only while no login is bound to
it (ADR 0158: a control whose precondition is unmet is absent).

### 3. The capability depends on the item types, and is its own section

`ai.password-reset` keeps `dependencies: ["vault.derived-records"]` — the
login item type the binding is made on — so choosing Password reset turns on
Derived item types with it. It is its own section of Settings › Features,
off until chosen, and its panel and background job load only after consent
(ADR 0130).

### 4. Mail is read in the browser, over JMAP, from the one server a person named

A page cannot open an IMAP or POP3 socket, so the reader speaks the one mail
protocol that is HTTPS: JMAP (RFC 8620, RFC 8621). A mailbox is *readable* when
it names a JMAP server, a password, and TLS; any other protocol is kept as the
person wrote it and is not read here. The capability declares one egress
(`external-service`, automatic, `PASSWORD_RESET_MAIL_PURPOSE`) and every
request goes through `ctx.egress.fetch`, so it is held while the plan denies
external services and refused before a socket opens if it strays.

The reader keeps a login on the server named: the session document's `apiUrl`
must be on the same origin as the server, no redirect is followed, a username
sends Basic and none sends a bearer token, and an error carries a code
(`unauthorized`, `unreachable`, `unsupported`, `malformed`) and nothing the
server said. A pass has one
30-second deadline for the session, the call and reading both answers, so a
server that never answers ends as `unreachable` and cannot hold the scan.

A server the reader could not open is refused when it is saved, not skipped
later: the mail server is a plain host name (a port goes in the port field),
checked by the same rule the reader applies, and only for a mailbox the app
would read (JMAP over TLS). Another protocol is kept as written. An item edited
outside the form can still carry an address the reader cannot use; the scan names
it in the tray like any other mailbox it cannot read.

### 5. Check reset mail only at the person’s request

During an active reset the person can request a single check of the mailbox
linked to that login. Require an unlocked vault and approved capability.
Stop if the run ends or access changes. Never schedule a mailbox scan.
A matching message tells the person to review their inbox. Keep links, codes
and message contents out of the Host and the notice. A message cannot start
another rotation.

## What this does not do

- **It does not reset a forgotten password.** The design for the ceremony that
  would is [ADR 0191](0191-forgot-password-ceremony-remote-browser.md) (proposed). The Host's web-login runner
  replays a *change* of password for a person who is logged in
  (`run_change_password_hooked`); there is no forgot-password run kind, no step
  that waits for a message, and no verb that follows an emailed link. A real
  one is a new run kind and recipe schema, new steps through the extension and
  the Host, and a way for the driver — not the Host, and not a model — to hold
  the mailbox login. That is its own ADR (mail access is account-takeover
  capable for every site the address resets).
- **It does not start a run today.** The hand-off keeps the one route that
  exists (`POST /api/v1/rotations`), which queues a job for the origin. Until
  the Host consumes it, what a person gets is the notice.
- **It does not read IMAP or POP3 mail.** That needs a reader in the authority
  plane, which then sees message content; the daemon's dependency budget and
  ADR 0076's value-blindness both argue for deciding that deliberately.

## Consequences

- A mailbox can be recorded with the server it really has (IMAP included) and
  can be checked when a reader is available.
- The reset list no longer lives outside the vault; there is one place a
  mailbox is configured, shown, shared and deleted.
- An enabled integration makes zero idle mailbox requests.
- `ResetMailMatch` carries a message id, so a second reset message for the same
  login and site is acted on rather than swallowed by the first.
