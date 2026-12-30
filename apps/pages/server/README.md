# The app's relay (`apps/pages/server`)

The server half of the one web deployment: a Connect callback relay and
management proxy for Vercel Connect, the GitHub App manifest relay and the
git-backup forge proxy. It
ships beside the app: the app itself is a static export (ADR 0090), so a
deployment that serves the relay runs `server/server.mjs` separately and
points the app at it; GitHub Pages serves the app without it. The
callback path holds no provider tokens or sessions. Management routes hold
the deployment `VERCEL_TOKEN` server-side — see ADR 0127.

## Layout

| Path | What it holds |
|------|---------------|
| `server/` | The relay itself: the callback, management, GitHub App and git-backup handlers, the `return_to` allowlist, the forge host guard, the pinned fetch, and the JSON boundary checks the connector handlers parse their input with (`json-boundary.mjs`). `server/server.mjs` serves all of them on `:8789` for local use (`npm run relay`); -w @opensesame/pages the Vite dev server mounts the GitHub App and git-backup handlers directly (`scripts/github-app-relay-plugin.mjs`). There is no serverless shape — the app deploys as static `dist/` only. |
| `server/test/` | `node --test` suites (`npm run test:relay`, -w @opensesame/pages also part of `test`). |

## What it does

When a Connect authorization is started with a `callbackUrl` pointing here,
the provider returns the browser to `/api/connect/callback`. The relay
forwards the browser to the app's `return_to` with every query param passed
through untouched. The app polls the connection and settles on `active`; a
`?connection=` landing also closes the popup early.

GitHub App Manifest registration uses the same relay shape:

- `GET /api/github-app/callback?return_to=…` — GitHub posts `code` + `state`
  here; the relay bounces the browser to `return_to` (same allowlist).
- `POST /api/github-app/convert` — proxies the one-time code to
  `api.github.com` so the SPA never needs CORS against GitHub. Pages uses
  this for localhost, GitHub Pages, and Vercel — one callback URL formula,
  no Host.

`return_to` allowlist: loopback http(s), the relay's own origin when it is
https, and `OPENSESAME_CONNECT_APP_ORIGINS` (comma-separated https origins).
Anything else gets a 400.

## Who may manage connectors

The relay is public, and an `Origin` header is something any non-browser
client can write. So the Origin allowlist is CORS, never authorization:

| Route | Gate |
|-------|------|
| `GET /api/connect/connectors` | Origin allowlist. Answers only the fields the Pages catalog maps (ids, names, service, timestamps, granted scope names) — never the upstream body whole. |
| `POST /api/connect/connectors` | Origin allowlist **and** `Authorization: Bearer <OPENSESAME_CONNECT_MANAGE_KEY>` |
| `POST /api/connect/authorize` | same, and `callbackUrl` must be this relay's own `/api/connect/callback` carrying only an allowlisted `return_to` (400 `invalid_callback` otherwise) |
| `POST /api/connect/revoke` | same |
| `POST /api/connect/connector/read`, `POST /api/connect/connector/update` | same |
| `POST /api/connect/token-check` | same. Proves a token can be acquired for a subject and answers its fingerprint, expiry, scopes and the service's verdict on it — never the token. |

The token-check response uses `verified: null` when a verification endpoint
has a mutable host without an independently trusted provider-owned suffix or
issuer binding. This applies to Auth0, Databricks, Okta, Shopify,
Workday and, when configured, Obsidian. The relay does not send their tokens
to those hosts. Connector setup and browser-local operation are unchanged;
fixed provider targets and the existing provider-owned suffixes remain eligible
for proof. Higgsfield verification also returns `verified: null`: its key is
a key ID and secret pair, which the single-key relay cannot supply, so no
request is sent.
A null verdict means proof is unavailable, not that a token failed.
A connector using a recognized service ID and a different recognized provider
ID as the prefix of its editable UID also receives a null verdict, even if both
providers use the same authorization host. Use matching service and UID IDs for
verification. Unknown or custom UID prefixes retain the existing behavior.

The relay generator reads the shared connector presets and the temporary
`spec/connectors/relay-verification-presets.json` entries for proof contracts
that have not yet been promoted to the shared catalog. These entries do not
create browser connector plans. A service and method may occur in only one
source: promoting it to the shared presets requires removing its relay-only
entry in the same change, so a later edit cannot silently leave stale proof
targets behind. Both sources remain subject to the verification-host policy.

The key is compared in constant time. With `OPENSESAME_CONNECT_MANAGE_KEY`
unset (or shorter than 32 characters) every mutation answers 403
`management_disabled` — the relay fails closed. A missing or wrong key is
401. Generate one with `openssl rand -base64 48`.

Pages sends the key only when the operator has provided it: it rides in the
sealed Vercel Connect record (`config/vercel-connect-auth`, field
`manageKey`) inside the vault, never in plaintext storage, and only on the
mutation routes above. A visitor without it can still list, and a create,
authorize or revoke from their session is refused.

If the relay sits behind a proxy that rewrites `Host` (the dev proxy below
does), set `OPENSESAME_CONNECT_RELAY_ORIGIN` to the relay's public origin so
`callbackUrl` still matches it.

`POST /api/github-app/webhook-pending` drains an installation's webhook
nudges only after GitHub itself answers `GET /app/installations/{id}` with
200 for a JWT the presented key signs, and names the same `app_id`. A key
that merely parses drains nothing.

`POST /api/git-backup/put` with `forge: "gitea"` takes a `baseUrl` that
must be a bare `https://host[:port]` origin — no userinfo, path, query or
fragment — whose name is neither an IP literal nor a DNS answer in a
loopback, private, link-local, CGNAT, metadata or other non-public range.
The request then connects only to the addresses that check vetted
(`server/pinned-fetch.mjs` answers the socket's lookup from that list, while SNI,
certificate verification and `Host` keep the name), so a resolver that
answers differently the second time (DNS rebinding) cannot steer it to a
private address. Forge requests never follow redirects. An operator can pin
the accepted hosts with `OPENSESAME_GITEA_HOSTS` (comma-separated `host` or
`host:port`; listed hosts are trusted as written and resolved normally).
Requests with no `Origin` are refused.

## Run it locally

```bash
export VERCEL_TOKEN=…                 # required for create/authorize/revoke
export OPENSESAME_CONNECT_MANAGE_KEY=… # ≥ 32 chars; unset → mutations refused
export VERCEL_TEAM_ID=…               # optional
export VERCEL_PROJECT_ID=…            # optional
export OPENSESAME_CONNECT_APP_ORIGINS=http://localhost:5180
node apps/pages/server/server.mjs        # :8789
```

Pages talks to this relay for managed connectors (GitHub included). Set
`VITE_CONNECT_CALLBACK_BASE=http://127.0.0.1:8789` in `apps/pages/.env.local`
(a git-ignored file you create).
With this relay there is no browser arm-token form — the relay holds the Vercel
token; a page with no relay asks for a Vercel access token and team and uses
them straight from the browser (ADR 0147).

## Deploy it

The Vercel project is rooted at `apps/pages` ([`vercel.json`](../vercel.json)):
it builds the static app with `VITE_BASE=/` into `dist/` only — no server
functions (ADR 0090). Run the relay separately
(`node apps/pages/server/server.mjs`) and point the app at it with
`VITE_CONNECT_CALLBACK_BASE` (build time) or `connectCallbackBase` in
`os-runtime-config.json` (deploy time). Set
`OPENSESAME_CONNECT_APP_ORIGINS` to the app origin, and
`OPENSESAME_CONNECT_MANAGE_KEY` (a Sensitive environment variable) if the
deployment should create, authorize or revoke connectors at all.

## Local HTTPS for providers that demand it

```bash
node scripts/dev/connect-dev-proxy.mjs          # :8443
```

Terminates TLS for `<lan-ip>.nip.io` (self-signed, generated into the
system temp dir) in front of Vite (`:5180`) and the relay (`:8789`), HMR
upgrades included. It prints the two values the session needs:

```bash
VITE_CONNECT_CALLBACK_BASE=https://<lan-ip>.nip.io:8443
OPENSESAME_CONNECT_APP_ORIGINS=http://localhost:5180
```

The proxy rewrites `Host` to `127.0.0.1:8789`, so also start the relay with
`OPENSESAME_CONNECT_RELAY_ORIGIN=https://<lan-ip>.nip.io:8443`.

Put the first in `apps/pages/.env.local` (dev) or `os-runtime-config.json`
(deploy). Visit the https URL once in the approving browser and accept the
dev certificate. Providers that accept plain loopback callbacks skip all of
this — leave the callback base empty.

## Telemetry relay

Run the separate, memory-only process in a private interactive terminal.
Pass the exact Pages origin, without a path or trailing slash.

```sh
node apps/pages/server/server.mjs telemetry https://app.example.org
```

Forward only `POST` and `OPTIONS /events` from your relay's HTTPS endpoint
to `127.0.0.1:8790`. Preserve Origin and Content-Length, cap bodies at 512
bytes, rate-limit intake and disable request and terminal logging. The proxy
sees IP addresses. Origin checks restrict browsers but cannot authenticate
events. Treat all counts as untrusted diagnostics. Keep console access private.

This process only receives events. Starting it does not activate Pages
collection. Check intake and playback with synthetic events by running
`node --test apps/pages/server/test/body-limit.test.mjs`.

In the relay terminal, enter `list` for event counts, errors, slow tasks
(200 ms or longer where supported) and rounded DOM readiness in milliseconds
(falling back to elapsed page time at activation). Enter `replay <id>` for
ordered screen categories and events. Pauses are capped at two seconds and
timestamps show original elapsed time. Enter `quit` to clear all data and exit.

The relay holds up to 200 timelines of 500 events each, expiring 30 minutes
after first receipt. Restarting the process discards all timelines.

Build Pages with `VITE_OPENSESAME_TELEMETRY_RELAY=https://relay.example.org`.
Leave `VITE_OPENSESAME_TELEMETRY_STORES` unset for this in-memory server.
The [hosted relay](../../../ops/vercel/telemetry/README.md) uses an explicit provider list.
On the official GitHub Pages site with the production relay and Supabase alone,
eligible personal-local sessions start replay automatically. Uncheck **Session
replay** in the notice or turn off **Settings → Features → Usage reports**.
This stops active replay and saves the choice in this browser. Clearing site
data resets it. Closing the notice leaves reporting on. Reports contain
event categories and timings. Vercel receives the source IP and Supabase stores
encrypted events for 30 minutes.

Other builds use explicit opt-in. New personal-local
installations offer an unchecked option after opening a vault. Only checking it
and applying starts sharing. Errors only is preselected. Errors and performance
also reports load and slow-task timing. Only Session replay links events.
Turn sharing off before changing the report type or storage provider. Escape declines. Each reload requires fresh opt-in. The usage report setting under **Settings → Features**
stops collection or starts a new timeline. Offline and excess events are dropped.

To verify first-run choices and playback locally, build with `https://relay.example`
and run `node apps/pages/server/test/body-limit.test.mjs --browser`. The harness
intercepts synthetic events in memory.
For the official Supabase build, use `--hosted-browser` instead to verify automatic replay and the cross-tab opt-out.
