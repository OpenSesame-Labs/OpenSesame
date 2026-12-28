# ADR 0235 — Vault sealing requires a passkey

- **Status:** Accepted
- **Date:** 2026-12-27
- **Amends:** [ADR 0180](0180-vaults-are-sealed-by-passkey-not-password.md) and [ADR 0232](0232-a-new-vault-is-one-page-and-a-password.md) wherever they allow typed sealing or password enrollment.

## Decision

**Standing rule (ADR 0235)** — Vault sealing requires a passkey (WebAuthn PRF). Never seal a vault with a password, PIN or other fallback. Fail closed on cancellation or missing support. Preserve password items, generation, import, autofill, recovery and supported unlock methods.

A vault stores passwords. Its contents never determine how it is sealed.
The user approves a passkey on their device or security key. An authenticator
may verify its user with its own PIN. OpenSesame never collects that PIN.
This applies to first run, setup, sign-in, pending import, joining a live
session, making a guest vault persistent and creating an independent vault.
Rotating a vault key also requires a new passkey.
A client without a passkey ceremony cannot initialize a vault. An unsuccessful
ceremony must leave recovery and setup completion pending. Offer another
compatible authenticator or a retry. Guest access stays available.

## Consequences

Keep the one-page entry and recovery offer from ADR 0232. Never add a password in Settings.
Tests and fixtures must use the current passkey ceremony. Restore backups
exported by the current app. Stored login passwords remain a primary feature.

Run the Pages sealing contract and `verify:first-vault` on changes to creation,
recovery, onboarding, agent guidance or browser journeys. A test or historic
decision asking for a typed seal is obsolete. Do not restore it to fix a test.
