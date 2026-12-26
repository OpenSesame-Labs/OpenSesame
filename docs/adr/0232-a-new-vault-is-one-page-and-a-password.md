# ADR 0232 — A new vault is one page and a password

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** OpenSesame maintainers
- **Amended:** 2026-12-26 — §1, §2, §9 and the first two consequences (the
  passkey is the only seal; see the Amendment at the end)
- **Amends:** [ADR 0180](0180-vaults-are-sealed-by-passkey-not-password.md) §1
  (a password may seal a new vault — withdrawn 2026-12-26; the passkey is
  the only seal, see the Amendment at the end),
  [ADR 0150](0150-live-sessions-browser-to-browser.md) §1 and
  [ADR 0115](0115-front-door-and-connector-directory.md) §1 (the front door's
  roads), [ADR 0154](0154-setup-configuration-choice.md) (setup is a link, not
  a step), [ADR 0090](0090-static-frontend-complete-without-backend.md) and
  [ADR 0033](0033-federated-identity-admission.md) §4 (sign-in is not a first
  screen, and no provider is on by default),
  [ADR 0221](0221-first-run-guidance-and-recommendations.md) §3 (no tour starts
  itself before a vault exists),
  [ADR 0188](0188-a-vault-can-begin-from-a-file.md) (where a file waits),
  [ADR 0130](0130-operator-controlled-capability-composition.md) (the Default
  set is applied when a vault is made, and the page says so)

## Context

A first-time tester, not a technical person, followed the on-screen steps and
could not make a vault. Read generously, the report describes a broken flow
and not a confused person:

- The first screen asked them to choose between setting up a vault, joining
  one and importing a file, before saying what a vault was.
- A tour then started by itself, over the screen, and its last step named two
  outcomes ("Sign in or create a local vault") and pressed neither. It ended on
  the sign-in screen with no vault. We reproduced this on the deployed site.
- They expected a user name and a password. They were offered Google through a
  third-party broker (`shoo.dev`), a passkey and a PIN, and could not tell
  whose account any of these was.
- On the first visit the service worker reloaded the page as it took over.
  A press or a half-typed secret in that second was lost: in our tests, every
  time.
- When something was refused, the reason was behind the bell and not on the
  form.

No automated walk caught it. Every one of them drives a browser that reports
itself as automated, and such a browser is never given the automatic tour.

## Decision

1. **A device with no vault opens on one page that makes one.** One key,
   and that key is a passkey: "Create vault with passkey" (amended
   2026-12-26; the page asked for a strong password before). The page says
   no account or email is needed. Every other way to start is a link under
   it: try it without saving (the guest vault), import a file, join a
   session, sign in instead (only where a provider is set up), choose
   features first. An answered setup record no longer changes this page.
2. **A passkey seals a new vault** (amended 2026-12-26; a strong password
   sealed before, one link away from a passkey). Product code never
   creates, seals or opens a vault with a password: the refusal is said on
   the form and in the tray. ADR 0180's reasons still hold (a password can
   be reused and phished), and with the password seal withdrawn there is no
   typed seal to attack offline either. A PIN does not seal a new vault on
   this page either; the recovery key (decision 5) is the recovery story. A
   scoped test allowance lets fixtures open password fixtures only under
   the test runner, never in product code.
3. **Setup's default is applied without asking.** Making a vault turns on the
   Default configuration (ADR 0154), whether a password, a passkey or a PIN
   seals it, unless the person chose features first. The page says so beside
   the key, and Settings changes any of them.
4. **No sign-in provider is on until a person adds one.** The compiled-in
   broker stays in the build (other sites' "Sign in with OpenSesame" uses it)
   but `defaultSignInMethods()` no longer offers it. A control that would have
   used it offers "Add a sign-in provider" instead.
5. **A recovery key is offered as soon as the vault opens**, in place of the
   "I understand this vault cannot be recovered" tick box. It is 160 random
   bits written as eight groups of four in an alphabet with no look-alikes, so
   it can be copied by hand; it can be printed or downloaded; it can be put
   off, and is then recommended later. The key is in the vault before it is
   shown, so one copied by hand works however the page is left; putting it off
   takes it out again, and the sheet says that first. A page left with the
   sheet open keeps the key, and asks again another day. Keys made before this still open.
6. **Nothing starts by itself until a vault is open.** A gate's tours are
   available from Support, and never automatic there: not over the page that
   makes a vault, and not over the one that unlocks it.
7. **The first service-worker claim does not reload the page.** An app update
   that arrives while a vault is being made waits until it is locked. The first
   document finishes without cross-origin isolation, as it did before the
   worker existed; the next load has it.
   Later updates wait as well, for as long as a vault is open or being
   opened, the wait for a second-step code included: a reload locks a vault,
   and erases one being tried without saving. The update lands when
   the vault is locked, or in a tab hidden for 30 seconds, and never there over
   a guest's vault.
8. **A failure is said beside the form it is about**, as well as in the tray.
   The pages that join a session do the same, and a join link with its end
   missing opens a page that says so, not the page that makes a vault.
9. **Two worded keys.** "Create vault with passkey" and "I've saved it"
   carry their words (amended 2026-12-26; the first was "Create my vault"
   when a password sealed). DESIGN.md's rule that an executing action is an
   icon key assumes a person who knows the product; these two are pressed
   once, by a person who does not. No other key is exempted.

`npm run verify:first-vault` walks the page as such a person would: tutorials
on, the browser not declaring itself automated, a service worker that arrives
late, mistakes first, on a desktop and two phones. It fails unless a vault
opens, and opens again with the same passkey and with the recovery key. It was
re-approved 2026-12-26 against the amended passkey seal.

## Consequences

- A vault sealed with a passkey opens on a second device through the
  passkey's own sync or an enrolled second authenticator; there is no typed
  secret to move. (Amended 2026-12-26: the password seal, its second-device
  story and its offline-attack surface on the exported header are withdrawn
  with decision 2.)
- Settings › Security manages the passkey enrollment, restoring
  [ADR 0180](0180-vaults-are-sealed-by-passkey-not-password.md) §2
  (amended 2026-12-26; a password wrap is no longer added, changed or
  removed). A change does not ask for the old one: the vault is already
  open, a PIN never asked either, and somebody who came in by their
  recovery key does not know it. Whoever holds an open vault can already
  read all of it.
- "Forgotten how to unlock?" offers the recovery key first, where the vault
  has one, and deleting only after it.
- A deployment that relied on Google through the broker being on must add it
  once: "Choose features first", then the Identity tab. A device that had
  already saved any setting keeps the broker on, because the old record wrote
  it down; one that never did loses the button, and its vault still opens.
- The first visit cannot use `SharedArrayBuffer`. Nothing on the create page
  needs it.
- Somebody joining a live session makes their vault the same way, sealed
  with a passkey (amended 2026-12-26; it was a password, not the PIN and
  tick box of [ADR 0136](0136-join-a-session-restored.md)).
- Giving consent is worded for the same reason a first visit is. The review of
  a feature says in sentences what it turns on, reaches and may ask for, with
  every declared claim one press below it, and its key says **Turn on**. A
  site sign-in lists what the site learns, and its key says **Allow**.

## Alternatives considered

- **Three short steps instead of one page.** Each step is simpler, but there
  are three chances to stop, and the report was about steps that led nowhere.
- **A passkey first.** Safer against phishing, but the prompt belongs to the
  operating system, fails on authenticators without PRF, and was one of the
  words the tester did not know. *Chosen 2026-12-26 (amendment below): the
  onboarding council rounds made the passkey the only seal; the ceremony's
  failure copy handles authenticators that cannot protect a vault, and
  `verify:first-vault` walks the real passkey create on a desktop and two
  phones.*
- **Keep the broker on and explain it.** The explanation is longer than the
  form, and it is about somebody else's product.

## Amendment (2026-12-26): a passkey seals the vault

The council review of the onboarding-restore work re-approved this gate with
the seal changed. A device with no vault still opens on one page that makes
one, setup still applies Default without asking, and every other start is
still a link — but the one page now seals the vault with a passkey, and
product code refuses to create, seal or open a vault with a password. The
scoped test allowance that lets fixtures open password fixtures is armed only
under the test runner. Decisions 1, 2 and 9 and the first two consequences
above are amended accordingly; everything else in this ADR stands.

This restores [ADR 0180](0180-vaults-are-sealed-by-passkey-not-password.md)
§1's passkey seal as the only seal. ADR 0180 §2 governs Settings, and its
§4 storage primitives stay for the CLI, the Node host, the offline-backup
reader and the fixtures — Pages product flows no longer reach them, which
also retires §3's Password tab for a legacy header: the refusal says what to
do instead. Password *items* inside the vault are unaffected; the refusal is
about sealing the vault, not about storing passwords in it.

`npm run verify:first-vault` remains the merge gate and was re-approved
against the amended contract: it walks "Create vault with passkey" as a
first-time person would, on a desktop and two phones, and fails if any
password create or unlock path appears.
