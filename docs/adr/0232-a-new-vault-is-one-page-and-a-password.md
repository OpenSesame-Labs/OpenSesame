# ADR 0232 — A new vault is one page and a password

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** OpenSesame maintainers
- **Amends:** [ADR 0180](0180-vaults-are-sealed-by-passkey-not-password.md) §1
  (a password may seal a new vault),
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

1. **A device with no vault opens on one page that makes one.** "Create your
   vault", a password typed twice, one key. The page says no account or email
   is needed. Every other way to start is a link under it: try it without
   saving (the guest vault), import a file, join a session, use a passkey or a
   PIN instead, sign in instead (only where a provider is set up), choose
   features first. An answered setup record no longer changes this page.
2. **A password may seal a new vault.** It is the one secret this person
   already understood. It must have at least 12 characters and pass the
   existing strength estimate; the refusal says what to do instead. A passkey
   and a PIN remain, one link away, and Settings recommends adding one. ADR
   0180's reasons still hold (a password can be reused and phished), so the
   strength rule is not optional and nothing shorter is accepted.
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
   A file of the app that fails to load does not reload the page over an open
   vault either. The page says so where the part belongs, keeps the vault
   open, and tries again when asked or when the connection returns. Only when
   the file is gone for good does it offer to load the page again, and it says
   what that costs.
   An unlock that was refused holds an update for two more minutes, so the
   refusal can be read. A lock waits at most three seconds for a draft to be
   saved: a lock that hangs is worse than a draft that is lost.
8. **A failure is said beside the form it is about**, as well as in the tray.
   The pages that join a session do the same, and a join link with its end
   missing opens a page that says so, not the page that makes a vault.
9. **Two worded keys.** "Create my vault" and "I've saved it" carry their
   words. DESIGN.md's rule that an executing action is an icon key assumes a
   person who knows the product; these two are pressed once, by a person who
   does not. Consent keys and the "Try again" of a part that did not load are
   worded for the same reason. No other key is exempted.
10. **The first login asks for a name and a user name.** A new item's form no
    longer opens with an invented name and user name: they read as somebody's
    real account and had to be deleted first. Left empty, the name becomes the
    website or the type. The password is still made for the person. Where the
    page already offers a tour, no card repeats the offer.
11. **A person in their own vault is "you".** Only somebody trying the app
    without saving is called a guest.

`npm run verify:first-vault` walks the page as such a person would: tutorials
on, the browser not declaring itself automated, a service worker that arrives
late, mistakes first, on a desktop and two phones. It fails unless a vault
opens, and opens again with the same password and with the recovery key.

## Consequences

- A vault sealed with a password can be opened on a second device, which a PIN
  vault cannot. An exported header can be attacked offline, which is why the
  strength rule stands.
- Settings › Security adds, changes and removes a password, replacing ADR
  0180 §2. A change does not ask for the old one: the vault is already open, a
  PIN never asked either, and somebody who came in by their recovery key does
  not know it. Whoever holds an open vault can already read all of it.
- "Forgotten how to unlock?" offers the recovery key first, where the vault
  has one, and deleting only after it.
- A deployment that relied on Google through the broker being on must add it
  once: "Choose features first", then the Identity tab. A device that had
  already saved any setting keeps the broker on, because the old record wrote
  it down; one that never did loses the button, and its vault still opens.
- The first visit cannot use `SharedArrayBuffer`. Nothing on the create page
  needs it.
- Somebody joining a live session makes their vault with a password too, not
  the PIN and tick box of [ADR 0136](0136-join-a-session-restored.md).
- Giving consent is worded for the same reason a first visit is. The review of
  a feature says in sentences what it turns on, reaches and may ask for, with
  every declared claim one press below it, and its key says **Turn on**. A
  site sign-in lists what the site learns, and its key says **Allow**.

## Alternatives considered

- **Three short steps instead of one page.** Each step is simpler, but there
  are three chances to stop, and the report was about steps that led nowhere.
- **A passkey first.** Safer against phishing, but the prompt belongs to the
  operating system, fails on authenticators without PRF, and was one of the
  words the tester did not know.
- **Keep the broker on and explain it.** The explanation is longer than the
  form, and it is about somebody else's product.
