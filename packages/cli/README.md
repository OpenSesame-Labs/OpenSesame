# @opensesame/cli

The Client CLI, binary `opensesame-id` (alias `opensesame-identity`; both names
are `bin` entries of this package, pointing at emitted `dist/bin.js`). It signs
in to the Identity API by device flow, loopback PKCE or as an anonymous guest,
keeps that session in a private file, polls claims, probes the Host API, and
opens a sealed vault export or offline backup to verify it or list its items
(names and paths, never values). It also serves the two MCP servers as
`opensesame-id mcp host|client`. It is the Client-plane counterpart of the Host
CLI, `opensesame` in [`apps/cli`](../../apps/cli).

## Find a command

The examples use the workspace binary `opensesame-id`. The published npm package
`@opensesame-labs/cli` calls the same client `opensesame`. If the native Host
CLI is also installed, run `npm exec --package=@opensesame-labs/cli -- opensesame --help`
to select the npm client explicitly.

Run `opensesame-id --help` for all commands. Use `opensesame-id vault --help`
or `opensesame-id help vault` for one group. Help does not require sign-in or
a running service. After `--`, the child process handles its own options.

## Where it fits

- **Used by:** people and scripts; nothing in the workspace imports it.
- **Builds on:** [`@opensesame/sdk-cli`](../sdk-cli) (device flow, loopback
  login, Identity API client, secret redaction),
  [`@opensesame/api-client`](../api-client) (the `host` verbs),
  [`@opensesame/vault-core`](../vault-core) (`openVaultFile`),
  [`@opensesame/app-core`](../app-core) (the Node host, installed before a
  vault is opened; the device side of a live session, for `session`),
  [`@nats-io/nats-core`](https://github.com/nats-io/nats.js) (the relay
  connection `session` joins over) and, for the `mcp` verb, [`@opensesame/mcp-host`](../mcp-host)
  and [`@opensesame/mcp-client`](../mcp-client), each loaded only when asked for.
- The session file is refused if anyone but its owner can read or write it
  (a POSIX mode check; it is skipped on Windows).
- `vault verify` and `vault ls` read the master password from a terminal
  only, and never print a field value.
- `--json` output redacts secrets.

## Surface

| Command | What it does |
|---|---|
| `login [--device\|--loopback\|--no-browser\|--anonymous] [--qr\|--no-qr]` | Sign in; `--anonymous` (alias `--guest`) starts a provisional guest |
| `auth status`, `logout`, `whoami` | Inspect or end the session |
| `project create --temporary [--name <name>]` | Create a temporary project |
| `claim poll <claimId> --token <osc_clm_…>` | Poll a claim |
| `agent init --anonymous [--name <name>]` | Register an anonymous agent |
| `host health [--host <url>]`, `host discover [--host <url>]` | Host API health and discovery |
| `vault verify <file>`, `vault ls <file>` | Open a vault export or offline backup; lists `account` items (a legacy `login` file lists as `account`) by name and path, never a method secret |
| `vault list`, `vault new <account\|secret\|note\|card> --name <n>`, `vault set\|edit <item>` | List the local vault (id, kind, name); create an item (`login` is accepted as `account`); change `--name`, `--username` or `--secret`. An account's password is typed here as a stored (`manual`) method; typing one over a method keeps where its pepper goes |
| `vault copy <item> [--field secret\|rest\|username]` | Copy through the one password facade (ADR 0174): the whole password, or what comes before a pepper slot; `--field rest` copies what follows it. A pepper is never asked for or stored. A password an earlier version sealed under a pepper (`legacy_password`) is converted in the vault app |
| `vault import <file>`, `vault export [--out <file>]`, `vault share <item>`, `vault sync [--pair <code>]` | Merge or write a sealed export of the local vault; share a secret once (link and code); sync with a tailnet drive (ADR 0144) |
| `session [<link>] list`, `session [<link>] invoke <connection> <operation> [--input key=value]...` | Join a host's live session as a **device** (ADR 0196), get the host's approval, then list the connections it granted or use one through the host's tab; see [Live sessions](#live-sessions-as-a-device) |
| `mcp host\|client` | Serve the host- or client-facing MCP tools on stdio (`OPENSESAME_MCP_TRANSPORT=http` for the host server's loopback HTTP); see [`mcp-host`](../mcp-host) and [`mcp-client`](../mcp-client) |

Global flags: `--json`, `--issuer <url>`, `--api <url>`, `--client-id <id>`.
The library entry exports `runCli`, `parseArgs`, `helpText`, `SessionFileSchema`
and `GlobalFlagsSchema`.

| Variable | Default |
|---|---|
| `OPENSESAME_ISSUER` | `http://127.0.0.1:8788` |
| `OPENSESAME_IDENTITY_API` | the issuer |
| `OPENSESAME_HOST_API` | `http://127.0.0.1:8787` |
| `OPENSESAME_CLAIM_TOKEN` | none; used by `claim poll` |
| `OPENSESAME_LIVE_LINK` | none; the live-session link `session` joins when none is given |
| `OPENSESAME_LIVE_CODE` | none; the invite code `session` sends when `--code` is not given |
| `OPENSESAME_STATE_DIR` | then `XDG_RUNTIME_DIR`, then `~/.config/opensesame`; holds `identity-session.json` |

## 1Password workflows

The top-level `find`, `inventory`, `audit`, `create api-credential`, `password`,
`reveal`, `run`, `env` and `service-account` commands use the shared
`app-core/lib/password-agent` workflow engine and the installed `op` CLI.

```bash
opensesame-id find openai stripe
opensesame-id create api-credential --title "OpenAI API Key" --vault Automation --stdin
opensesame-id password "Example Login" --vault Automation --stdin --apply
opensesame-id run --env "OPENAI_API_KEY=op://Automation/OpenAI API Key/credential" -- node app.js
opensesame-id run --env "API_KEY=os://personal/<item-id>/apiKey" -- node app.js
opensesame-id run --mount "CERT_FILE=os://personal/<item-id>/certificatePem" -- node app.js
opensesame-id env write .env.tpl "OPENAI_API_KEY=op://Automation/OpenAI API Key/credential"
opensesame-id env run .env.tpl -- node app.js
opensesame-id service-account setup --vault Automation --create-vault --write --save-vault Personal
```

Creation and password changes accept secrets from a pipe or `--clipboard`,
verify every write by reading it back, and never retry a write. Passwords retain
exact bytes; `password` compares unless `--apply` is supplied. Discovery and
receipts contain metadata and references. `reveal` refuses unless
stdin and stdout are both TTYs, you pass `--reveal`, and `op://` reveals also need
`--desktop`. Desktop `run` and `env run` need `--desktop` as well. Every path
that would print or inject plaintext then asks the OpenSesame app for CLI
integration approval for this terminal session (PIN or passkey in the app; 600 s
idle expiry). If the app is not running or you deny, the command refuses with a
clear message. Each allowed reveal writes a value-free receipt to stderr. Prefer
`opensesame-id run` / `os run` with
`--env NAME=op://…` or `os://…` (1Password-style references), or `env run`, for
scripts — the same `run` wrapper pattern as `op run`, `infisical run`, and
`doppler run`. An `os://vault/item/field` reference resolves against this
device's OpenSesame vault (unlocked on the terminal); `--mount NAME=<ref>`
instead writes the secret to a private temp file for the child's lifetime,
sets `NAME` to its path, and removes it when the child exits. Injected
values are masked wherever the child prints them. `env resolve` is retired — it wrote plaintext at rest — in favor of `env run`. The broker lane
(network stand-in swap) is a mode of `run`, not a separate top-level command:
`run --agent-proxy --env NAME=os://… --paths NAME=/prefix --methods NAME=GET`
gives the child a scoped surrogate for an `os://` item under
`connections/<org>[/<project>]/<provider>` and never the credential. That lane
runs in the native `opensesame` CLI with the `surrogate-proxy` plugin
switched on; this CLI accepts the flags and fails closed. The selected child receives
injected secrets and
its exit status is preserved; the provider service token is removed before
that child starts.

Authentication selects `OP_SERVICE_ACCOUNT_TOKEN`, then a saved service account,
then desktop authentication. `--desktop` bypasses tokens. An unreadable saved
account fails closed. `service-account connect --stdin`, `status`, `recover` and
`forget` manage local unattended access; forgetting does not revoke the remote
account. macOS stores the token in Keychain, Windows uses DPAPI, and Linux uses
an encrypted file with the existing owner-only at-rest key. `doctor` checks
installation and settings without opening the token store or accessing vaults.

## Live sessions as a device

A person hosting a live session (ADR 0150) can let a terminal use some of their
connections without ever handing it a credential (ADR 0196). The terminal joins
over the session's NATS relay — it has no WebRTC — runs the RFC 8628 device
authorization grant against the owner's tab, and, once the owner has compared
a code on their own screen and picked connections, lists or uses them. The
owner's tab makes every call and answers with labels and links only.

```bash
export OPENSESAME_LIVE_LINK='https://…#live=v1.…'   # a bearer: keep it out of history
export OPENSESAME_LIVE_CODE='BCDF-GHJK'             # only in an invite session
opensesame-id session list --connection c-github
opensesame-id session invoke c-github provider.repositories.read --json
```

- `--connection ID` (repeatable) names connections you would like, in the
  request; it never grants one, and the host's Allow sheet does not show it yet
  (the host chooses from what it can lend). `invoke` names the connection it
  uses the same way. The invite code may be typed any way the host showed it
  (case, spaces and the dash are forgiven). `--name LABEL`
  is what the owner is asked about (default `opensesame-id on <hostname>`).
  `--timeout SECONDS` bounds the whole command (default 900).
- The terminal prints the code to compare on **stderr**, with the progress
  lines; **stdout** carries only the result, or with `--json` exactly one
  document (`{ok: true, …}`, or `{ok: false, error, message}` on failure, with
  the same message on stderr). Nothing printed names the link, the invite code
  or the device code.
- Every failure is a plain sentence and exit status `1`: the owner declined,
  the request lapsed, no one answered in time, the relay is unreachable, the
  session ended. A link that names no NATS relay is refused before anything is
  contacted. Ctrl-C leaves the session.
- The command always leaves the session before it returns, and waits briefly
  for its goodbye to reach the relay so the owner's tab drops the seat and the
  grant at once.

## Develop

```bash
npm run dev -w @opensesame/cli -- --help       # run directly from source
npm run dev -w @opensesame/cli -- vault --help
npm run test -w @opensesame/cli
npm run typecheck -w @opensesame/cli
```

`src/capability-parity.test.ts` checks the verbs against
[`@opensesame/capability-registry`](../capability-registry); a new verb needs
a registry entry.

## Related

- [ADR 0017](../../docs/adr/0017-host-client-product-topology.md) — host/client
  topology
- [ADR 0133](../../docs/adr/0133-shared-app-core.md) §5 — the CLI as an
  app-core host
- [ADR 0065](../../docs/adr/0065-agent-surface-parity.md) — agent-surface parity
- [`skills/opensesame-clis`](../../skills/opensesame-clis/SKILL.md)

Private HTTPS requests use a human-approved lease. In an interactive terminal,
review the exact destination and credential before approving with desktop authentication:

```sh
opensesame-id lease approve https://api.example.com/v1/me --secret op://Automation/Example/credential --desktop --expires-in 10m --uses 1
opensesame-id request https://api.example.com/v1/me --secret op://Automation/Example/credential --lease <lease-id>
opensesame-id lease status <lease-id>
opensesame-id lease list
opensesame-id lease revoke <lease-id>
```

The durable SQLite store contains authority metadata and budgets, never credential
values or response bodies. Grants bind the exact URL fingerprint, reference,
header, prefix, local principal, and credential version. Every attempt claims a use
atomically before reading, rechecks the version, and consumes that use even if the
read or request fails. There are no automatic retries. Defaults are ten minutes
and one use; maximums are one hour and ten uses. Requests require HTTPS on port
443, exclusively public DNS answers, pinned TLS, and bounded responses and time.
Output contains only a receipt, including a safe numeric echo count.

Credential helpers resolve through absolute executable PATH entries outside the
current directory. Their working directory and interpreter startup environment
are controlled before credentials enter the process. The explicitly selected
child runs in the caller's working directory after the provider token is removed.

## Installed delivery and local security

`npm run build -w @opensesame/cli` emits a bundled Node ESM CLI and
its declaration files; it does not require `tsx` at runtime. Source development
uses `npm run dev -w @opensesame/cli -- <command>`.

Build the native `opensesame` release binary with the pinned Rust toolchain and
`CARGO_TARGET_DIR`, then run `npm run pack:release -w @opensesame/cli`.
The release build requires and copies that platform's native companion into
`dist/native/<platform>-<architecture>/`. The generated installable tarball
contains the bundled CLI and companion, and no unresolved workspace dependencies.
Create separate release artifacts for each supported platform. A missing native
companion fails release packaging. Public declarations inline the workspace
and Zod type closure; the archive declares the pinned Node type dependency.
After prefetching its declared dependencies into the npm cache, validate the
actual archive with `npm run test:archive -w @opensesame/cli -- <archive.tgz>`.
This installs offline outside the workspace, checks normal JavaScript and strict
TypeScript imports, and exercises the packaged companion through public commands.

`vault retired inspect|enroll|remove|clear-stale|clear-events` uses fresh local
owner authentication and configured factors. Enrollment requires an explicit
`--response reject|synthetic_decoy`; `--retention-days` accepts 1–90. Passwords,
PINs, retired passwords and factor codes are read from the terminal, never argv.
`--primary password|pin` and `--factor totp|email|sms|recovery` select configured
routes. Identity API sign-in grants no management authority.

`security canary serve --pairing <file> --state <directory>` runs the paired
loopback receiver until SIGINT/SIGTERM. The pairing file must be owner-only 0600;
the service owns a private 0700 state directory. Only an owner-signed canary
artifact for this pairing can reach the inert MCP service.
