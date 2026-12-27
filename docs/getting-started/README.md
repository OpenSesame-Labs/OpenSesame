# Getting started

Run commands from the repository root. For the [standalone app](#the-app-with-no-backend)
or [mock SDK examples](#an-example-integration), you only need Git, Bash,
Node.js and npm. The [full stack](#the-app-with-its-backends) also uses Rust,
curl and OpenSSL.

## 1. Prerequisites

| Tool | Version | Needed for |
|---|---|---|
| Node.js | [`engines.node`](../../package.json) | Everything TypeScript |
| npm | [`packageManager`](../../package.json) | Workspace installs and scripts |
| Rust | the version `rust-toolchain.toml` pins | The Host plane (`crates/gateway`, `crates/daemon`, `apps/cli`, `crates/`) |
| PostgreSQL | any supported release | Migrations, bootstrap and PostgreSQL tests. Local Identity can run in memory. |
| Docker | optional | The Compose stacks in [`ops/compose`](../../ops/compose) |
| Chromium | optional | Browser checks such as `verify:first-vault` |

On Linux, native CLI/daemon builds link the distribution's `libdbus-1` so
security updates follow the OS packages. Install `libdbus-1-dev` and
`pkg-config` to build, plus `dbus-daemon` for the isolated keychain tests
(Debian/Ubuntu package names). Deployed Linux binaries require `libdbus-1-3`;
macOS and Windows use their own platform keychain APIs.

## 2. Install

If you use mise, run `mise install --locked` for the project toolchains.
Check `node --version` and `npm --version` against [package.json](../../package.json).
Then run

```bash
npm run deps:install
```

This runs `npm ci` when needed and installs the repository's Git hooks
unless you already have a hooks path. Run `npm run setup:hooks` to switch
an existing configuration to the repository's hooks.

`npm run bootstrap` installs dependencies, sets up hooks, and applies existing
Identity database migrations. After a schema change, first run
`npm run db:generate -w @opensesame/database` and review the generated
migration. Bootstrap needs `DATABASE_URL` set to a Postgres instance
(see [`.env.schema`](../../.env.schema)).

## 3. Run something

### The app, with no backend

For work on the vault or shared controls, run `npm run dev:pwa:core`.
It uses the minimal local profile and leaves out optional modules. This
avoids downloading and compiling the native networking runtime on first
launch. Both commands serve the same local URL.

For all optional modules, use the command below. The first run prepares
the networking runtime, which can take several minutes and needs Linux
x64 for a cold build. Later runs reuse the verified cache.

```bash
npm run dev:pwa
```

Open <http://localhost:5180/OpenSesame/>. Use `localhost` for passkeys.
Create a vault with a password, or choose **Try it without saving** to
continue as a guest. Vite serves the app with live updates. The vault works
[without a backend](../adr/0090-static-frontend-complete-without-backend.md).
Press Ctrl+C before switching to the full stack on the same port.

### The app with its backends

```bash
cargo fetch
npm run dev -w @opensesame/pages
```

`scripts/dev/pages-dev.sh` starts the Host API (`:18787`), the Identity API
(`:18788`), the mock upstream IdP (`:9090`), four more mock IdPs for the demo
social providers (`:9091`–`:9094`) and Vite (`:5180`) together, and keeps
development keys in `~/.local/state/opensesame/development` so they survive
restarts without landing in git. The first offline Host build can take
several minutes. When the launcher prints **Pages UI**, open
<http://localhost:5180/OpenSesame/>.

### The Identity plane alone

Run the mock provider and Identity API in separate terminals. After both
start, run the health check in a third terminal. Expect `{"status":"ok"}`.

```bash
npm run dev -w @opensesame/mock-upstream-idp          # :9090
OPENSESAME_ALLOW_DEV_DEFAULTS=1 npm run start -w @opensesame/control-plane   # :8788
curl -fsS http://127.0.0.1:8788/v1/health/live
```

`OPENSESAME_ALLOW_DEV_DEFAULTS=1` allows generated development secrets; the
value must be exactly `1` (or `0`), and it is refused on a networked listener.
`OPENSESAME_ENV=development` on its own only names the mode: without an
`OPENSESAME_CLAIM_PEPPER` the Identity API still refuses to start. In
production (or on a networked listener) it requires an
`OPENSESAME_CLAIM_PEPPER` of at least 32 characters, an
`OPENSESAME_OPERATOR_TOKEN`, a `DATABASE_URL` and HTTPS endpoints.

### The Host plane alone

```bash
npm run dev:host                        # Host API on 127.0.0.1:8787
npm run dev:daemon                      # daemon on 127.0.0.1:18790
npm run dev:cli -- daemon status
```

Keep the Host and daemon running in separate terminals. Check status in a third.
For device login, also start the Identity API on port 8788 and run
`npm run dev:cli -- login --flow device --no-browser`.

`dev:host`, `dev:daemon` and
`dev:cli` source `scripts/dev/local-env.sh`, which selects development mode and
generates, under `~/.local/state/opensesame/development`, the operator token
and claim pepper the binaries refuse to start without, plus a connection key
and a receipt-signing key. Run bare, `opensesame host run` and
`opensesame daemon run` exit unless you supply the mode and secrets yourself:
`OPENSESAME_ENV` or `OPENSESAME_ALLOW_DEV_DEFAULTS=1`, and
`OPENSESAME_OPERATOR_TOKEN` and, for the Host, `OPENSESAME_CLAIM_PEPPER`, each
an explicit secret of 32+ characters.

The host CLI also carries the sealed store (`opensesame pass …`, compatible
with `pass`), certificate issuance (`opensesame cert issue`) and developer
environment resolution (`opensesame dev`). `pass` and `cert` are former
top-level verbs the binary still accepts; `opensesame --help` shows them under
`vault` and `access`, and `dev` stays top-level. See
[`skills/opensesame-clis`](../../skills/opensesame-clis/SKILL.md) for the full
verb list.

### An example integration

Try two [SDK examples](../../examples/README.md) without running any services.
The mocks complete automatically, so you can ignore the demo links and codes.

```bash
MOCK_DEVICE_FLOW=1 npm run start -w @opensesame/example-headless
MOCK_AGENT_FLOW=1 npm run start -w @opensesame/example-agent
```

For browser sign-in, start the [Identity plane](#the-identity-plane-alone)
on port 8788. Run the relying party in another terminal and open
<http://127.0.0.1:5174/> to match its registered redirect address.

```bash
npm run dev -w @opensesame/example-rp-alpha -- --host 127.0.0.1
```

## 4. Test

```bash
npm run typecheck                                  # all TypeScript workspaces
npm test                                       # all TypeScript tests (Vitest)
cargo test --workspace --all-targets    # all Rust tests
npm run lint && npm run quality                       # what CI checks besides tests
```

One package at a time is faster while you work:

```bash
npm run test -w @opensesame/app-core
npm exec -w @opensesame/app-core -- vitest run src/lib/vault
cargo test -p opensesame-sealed-store
```

For a first browser check, install Playwright's Chromium with
`npm exec -- playwright install chromium` or set `PLAYWRIGHT_CHROMIUM` to
the path of an installed Chromium executable. Then build and walk vault
creation and reopening on desktop and phone layouts.

```bash
npm run build -w @opensesame/pages
npm run verify:first-vault -w @opensesame/pages
```

See [the command reference](../contributing/commands.md) for the other
browser checks required by your change.

## 5. Next

- [Repository tour](repository-tour.md) — where each kind of code lives and
  which rules apply to it.
- [Architecture](../architecture/README.md) — how the planes fit together.
- [Contributing](../contributing/README.md) — the gates your change has to pass
  and why each exists.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| A `node` or `npm` command fails on `NODE_OPTIONS` | Your shell exports `NODE_OPTIONS` with a flag such as `--import tsx` that Node refuses there (the git hooks `unset` it for the same reason). Run with `NODE_OPTIONS=` in front, or unset it. |
| Installed module lockfile does not match `package-lock.json` | Older npm versions can omit platform fields. Check `npm --version`, select the npm version pinned by `packageManager`, then retry `npm run deps:install`. |
| Host build fails in offline mode | Run `cargo fetch` from the root again after updating the checkout. Check the Linux prerequisites above for linker errors. |
| The guest claim mock needs another port | Run `OPENSESAME_MOCK_IDP_PORT=9190 npm run dev -w @opensesame/pages`. The Identity API follows the selected port unless you set `OPENSESAME_TRUSTED_UPSTREAMS` yourself. Ports 9091 through 9094 serve the social providers. |
| A development service exits during startup | Check the first error in that service’s log. Stop a previous local stack with Ctrl+C. If port 18788 is busy, launch with `OPENSESAME_CONTROL_PLANE_PORT=18789 npm run dev -w @opensesame/pages`. |
| Passkey prompts fail on the dev server | Use `http://localhost:5180`, not `127.0.0.1`. |
| `db:migrate` exits with `DATABASE_URL is required` | For in-memory development use `npm run deps:install`. For migrations export `DATABASE_URL` first. |
| Identity API refuses to start | Set `OPENSESAME_ALLOW_DEV_DEFAULTS=1` for local runs (exactly `1`; `true` is refused). |
| `host run` or `daemon run` exits on a missing secret or mode | Start them with `npm run dev:host` / `npm run dev:daemon`, which provision development secrets. |
| `npm run quality` fails with "improvement not recorded" | You made a file smaller or simpler. Run `npm run quality:gate -- --update` and commit the baseline. |
| `npm run quality` fails on the docs index | You added an ADR, an audit or an evidence directory. Run `npm run docs:index`. |
