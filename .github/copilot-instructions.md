Follow the root `AGENTS.md`. That file is the canonical agent context.

Before v1, reject legacy support in code, tests and fixtures. Follow the
[canonical rule](../AGENTS.md#no-legacy-support-before-v1) when a flow changes.

When asked to run the app locally, attach a live HMR debug session and watch
it: start `npm run dev:web` -w @opensesame/pages (or `dev` for the full
stack), open `http://localhost:5180`, subscribe to console / page / network
errors, and patch the hot-reloaded process. Do not hand off a URL or switch
to a production `dist/` unless a merge gate was requested.

See `skills/local-debug-session/SKILL.md`.

**Standing rule (ADR 0235)** — Vault sealing requires a passkey (WebAuthn PRF). Never seal a vault with a password, PIN or other fallback. Fail closed on cancellation or missing support. Preserve password items, generation, import, autofill, recovery and supported unlock methods.
