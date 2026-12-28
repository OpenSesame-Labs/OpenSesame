# ADR 0180 — A new vault is sealed by a passkey, never a master password

- **Status:** Accepted (partly superseded)
- **Date:** 2026-10-06
- **Deciders:** OpenSesame maintainers
- **Amended by:** [ADR 0235](0235-passkey-only-vault-sealing.md) — **Standing rule (ADR 0235)** — Vault sealing requires a passkey (WebAuthn PRF). Never seal a vault with a password, PIN or other fallback. Fail closed on cancellation or missing support. Preserve password items, generation, import, autofill, recovery and supported unlock methods.
- **Supplements:** ADR 0091 ([account exits and the unlock ceremony](0091-account-exits-and-unlock-ceremony.md)),
  ADR 0158 ([Settings rows act or are absent](0158-settings-rows-act-or-are-absent.md))

## Context

The unlock screen and Settings › Security offered three ordinary keys: a
passkey, a PIN and a master password. The master password is the one typed
secret a person can reuse, phish and lose to an offline attack on the
exported header, and it needs a strength meter, a reminder and a "forgot it"
story that a passkey does not. Products such as [Pocket ID](https://pocket-id.org/)
take the other road: the only way in is a passkey.

## Decision

1. **Only a passkey can seal a new vault.** Never offer a typed method.
2. **Settings › Security never adds or changes one.** The Password row is
   drawn only on a vault that already holds a password wrap, and its one
   action is Remove (ADR 0158: a row acts or is absent). `SecretKeyCard` is
   the PIN card; there is no password card and no "Use a password instead"
   alternative in any key sheet. The tutorial "Change the master password"
   and its `settings.master-password` target are gone.
3. **An existing vault still opens.** A header that already carries a
   password wrap keeps its Password tab at unlock, exactly as before — the
   header on disk says which challenges the vault enrolled, and removing the
   tab would strand data that has no recovery. The person is moved off it
   from Settings: add a passkey, then Remove the password (refused while it
   is the last key, as ever).
4. **Tests** — Create a fresh vault with a passkey. Exercise recovery
   using a backup exported from the current app.

## Consequences

A browser or authenticator without PRF cannot create a vault. Existing vaults
remain accessible through their enrolled methods. See ADR 0235.
