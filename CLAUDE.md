<!-- AGENTS.md is the canonical agent context file for this repo; this import keeps CLAUDE.md in sync with it. -->
@AGENTS.md

**Standing rule (ADR 0235)** — Vault sealing requires a passkey (WebAuthn PRF). Never seal a vault with a password, PIN or other fallback. Fail closed on cancellation or missing support. Preserve password items, generation, import, autofill, recovery and supported unlock methods.
