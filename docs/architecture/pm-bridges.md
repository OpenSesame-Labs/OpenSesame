# Password-manager bridges

How foreign password-manager clients reach OpenSesame, and how foreign
password-manager stores reach OpenSesame's connector host. Decisions and
rationale are in
[ADR 0052](../adr/0052-password-manager-ecosystem-bridging.md) (strategy,
planes, licence policy, roadmap) and
[ADR 0053](../adr/0053-pm-bridge-binaries.md) (crate layout, daemon
dependency budget). Enforcement invariants come from
[ADR 0005](../adr/0005-authority-handle-connectionref.md) (no agent-facing
plaintext), [ADR 0048](../adr/0048-capability-moded-connector-discovery.md)
(capability modes, dependency quarantine) and
[ADR 0049](../adr/0049-derived-short-lived-materialization.md) (password
managers never mint).

## Two directions, two topologies

The word "bridge" covers two unrelated data flows. They have different
processes, different dependencies, and different planes; keeping them
visually separate is most of the architecture.

### Direction 1 — serve their clients (inbound, local IPC)

A foreign client speaks its own protocol to a small OpenSesame binary,
which reads the sealed store in-process. No daemon, no gateway, no network.

```
 keepassxc-browser ext ──┐ stdio (native messaging: u32-LE len + UTF-8 JSON)
 browserpass ext ────────┤        ─ or ─
 gopass-jsonapi consumer ┤ UDS ($XDG_RUNTIME_DIR, opt-in, conflict-checked)
 libsecret consumer ─────┘ D-Bus session bus (planned, not built)
             │
             ▼
   ┌─────────────────────────────────────────────┐
   │ crates/pm-bridges  (one `entry` program per │
   │   surface; `opensesame` runs it when started│
   │   under the bridge's link name)             │
   │   keepassxc   browserpass   gopass          │
   │  ── all default-off behind a cargo feature  │
   │  ── approval per caller (ADR 0052 §2b):     │
   │     keepassxc pairing, or manifest install  │
   └───────────────────┬─────────────────────────┘
                       │ in-process (opensesame-sealed-store)
                       ▼
        crates/sealed-store  →  StoreRoot / Entry / otp / generate
                       │  git-native ciphertext tree, anti-rollback revisions
                       ▼
        ~/.password-store  (or OPENSESAME_BRIDGE_STORE_DIR / OPENSESAME_STORE_DIR /
                            PASSWORD_STORE_DIR — never the active tomb)

   pairing state (keepassxc): ~/.config/opensesame/bridges/keepassxc.json
                  (public keys + name + created — never secrets)
```

The exceptions to "no gateway" are server-API surfaces rather than local IPC,
and therefore live on the gateway. One is the **Vault KV v2 read facade**:

```
 ESO / Terraform / bao CLI ── HTTPS + X-Vault-Token ──► crates/gateway
                                                          │ default OFF
                                                          │ (OPENSESAME_KV_FACADE)
                                                          ▼
                                            read view over existing gateway
                                            secret storage — no new tables
                                                          │
                                                          ▼
                                                   receipt per read
```

The other is the **Bitwarden-compatible server**
([ADR 0141](../adr/0141-bitwarden-compatible-server.md),
[ADR 0148](../adr/0148-bitwarden-bridge-and-importer.md)): Bitwarden's own
clients sign in and sync against the gateway's `/bitwarden` mount
(`crates/bitwarden-server`). It exists only in a build with the gateway's
`bitwarden-compat` feature and is mounted only when
`OPENSESAME_BITWARDEN_COMPAT=on`. It stores opaque `EncString`s and holds no key
that opens a vault.

### Direction 2 — consume their stores (outbound, brokered)

A foreign store is an upstream. The connector host produces a declarative
plan; the CLI's async call site executes it through a provider crate. The
agent never sees the value — it holds a ConnectionRef and the Host performs
the call.

```
 agent ── ConnectionRef + Intent ──► Host API ──► crates/connector-host
                                                        │
                                                 human_plan(provider, op)
                                                        │
                    ┌───────────────────────────────────┴───────────────┐
                    ▼                                                   ▼
      HumanProviderPlan::SealedStore                 HumanProviderPlan::Command
      (in-process, no subprocess)                    (legacy: bw / op /
                    │                                 keepassxc-cli / security)
                    │                                                   │
                    ▼                    HumanProviderPlan::Bitwarden ──┤
        crates/sealed-store              HumanProviderPlan::Passbolt* ──┘
                                                        │
                          execute_human_plan() ⇒ Unavailable  (as GitHubApp does)
                                                        │
                                     async call site in apps/cli
                                                        ▼
                        crates/provider-bitwarden   crates/provider-passbolt*
                        crates/kdbx-bridge (file, not network)
                                                        │
                        session-bound, memory-resident (SecretBox + zeroize),
                        host + TLS pinned in-crate, redirects refused
```

`*` = stretch surfaces (ADR 0052 tier 2): planned, and not present in this
checkout (there is no `crates/provider-passbolt`, no `HumanProviderPlan`
variant for it, and no Secret Service bridge — the `secret-service` and
`webdav` features of `crates/pm-bridges` are declared and gate nothing).

The `Unavailable`-in-sync / execute-in-async split is not a workaround: it
is the existing `HumanProviderPlan::GitHubApp` pattern, which keeps
`execute_human_plan` synchronous and dependency-light while the async
executor lives where a TTY exists to prompt for a master password.

## Plane classification

Every surface is classified before it is built, using the ADR 0052 §2 rule:
a bridge may yield plaintext **iff** (a) the caller is the same local user
session, (b) that caller identity passed a one-time human approval, and
(c) the surface is only reachable over local IPC or loopback. A surface
failing any clause is agent-plane and yields no plaintext.

| Surface | Plane | Yields plaintext? | (a) caller authn | (b) approval ceremony | (c) reachability |
|---|---|---|---|---|---|
| ConnectionRef + Intent invoke | **agent** | **No** — receipt only | Host session/grant | grant issuance | Host API |
| MCP tools (`packages/mcp-host` / `mcp-client`) | **agent** | **No** — denylisted tool names | MCP session | — | MCP |
| WIT connector world | **agent** | **No** — `secrets.get` banned | Wasm host | — | in-process Wasm |
| `opensesame pass show --reveal` | human | Yes | TTY / `--reveal` (`require_reveal`) | the human ran it | local process |
| `pass import-kdbx` | human | n/a (writes in) | TTY | the human ran it | local process |
| `pass export-kdbx` | human | Yes (plaintext-equivalent file) | TTY / `--reveal` | the human ran it | local process |
| Pages KDBX / CXF import | human | in-page only | vault unlock | the human ran it | browser, offline |
| Pages CXF export | human | Yes (file) | vault unlock | explicit export action | browser, offline |
| browserpass stdio host | human/device | Yes | stdio parent = the browser | native-messaging manifest install | stdio only |
| gopass-jsonapi stdio host | human/device | Yes | stdio parent = the browser | native-messaging manifest install | stdio only |
| keepassxc bridge — stdio mode | human/device | Yes | stdio parent + NaCl-box client key | `opensesame bridge keepassxc pair` (bounded window, fingerprint shown) | stdio only |
| keepassxc bridge — UDS mode | human/device | Yes | socket mode `0600` under the user's `$XDG_RUNTIME_DIR` (same user) + client key | same pairing ceremony | `$XDG_RUNTIME_DIR` socket, opt-in |
| Secret Service bin (stretch, not built) | human/device | Yes | session bus, same user | explicit enable + name-conflict refusal | session D-Bus, opt-in |
| WebDAV KDBX (stretch/likely cut, not built) | human | Yes (a KDBX file) | loopback + token | explicit enable | loopback only |
| Vault KV v2 read facade | **ops** | Reference-first; credential bytes only from `secret/materialize/{name}`, provider-minted and short-lived, where the connection's policy is `derived_short_lived` (ADR 0049) | `X-Vault-Token` → existing session/operator validation | operator sets `OPENSESAME_KV_FACADE` (default off) | gateway; **receipt emitted per read** |
| Bitwarden-compatible server | human | No — opaque `EncString`s; the client holds the keys | Bitwarden sign-in (password, API key, authenticator) | the person's own account | gateway `/bitwarden`; needs the `bitwarden-compat` build feature and `OPENSESAME_BITWARDEN_COMPAT=on` |
| Bitwarden/vaultwarden consume-client | human | Yes, to the human who unlocked | TTY master password | connection configured by its owner | outbound from `apps/cli` |
| Passbolt consume-client (stretch, not built) | human | Yes, to the human who unlocked | TTY key passphrase | connection configured by its owner | outbound from `apps/cli` |
| Discovery probes (`connection-detect`, `cli_probe`) | device | **No** — names and presence only | daemon operator gate | — | loopback/UDS, no network |

Reading the table: the top three rows are the product's invariant and none
of the work below them changes those rows. Everything that yields plaintext
sits on a row where a human, on this machine, already could have obtained
the same value by running `opensesame pass show --reveal`.

## Why the daemon is absent from both diagrams

Deliberately. `crates/daemon` depends on none of `crates/pm-bridges`,
`crates/kdbx-bridge` or `crates/provider-bitwarden`, so the dependencies they
bring — the NaCl box in `opensesame-xkeys`, `keepass` — do not enter its tree on their account.
(`reqwest` and, on Linux, `zbus` through the platform-keychain `secret-service`
backend are in the daemon's tree for their own reasons; neither is among the
gate's banned crates.)

`scripts/audit/daemon-deps-gate.sh` audits `opensesame-connection-detect`'s full
tree against a fixed allowlist, plus banned crates (`sqlx`, `oauth2`,
`jsonwebtoken`, `chacha20poly1305`, `task-bus`, `wasmtime`, `cranelift-codegen`)
in the daemon's manifest and depth-1 resolved tree and in the `invoke-through` /
`tailscale-authn` / `uds-authn` trees. A workspace member the daemon does not
depend on appears in none of those, which is what makes this topology legal without amending
ADR 0048 §5 — and what makes `npm run audit:daemon-deps` the regression alarm
if someone later wires a bridge into the daemon. Full argument in
[ADR 0053](../adr/0053-pm-bridge-binaries.md) §2.

## Acquisition modes for password-manager providers

ADR 0048's order is **MINT → INVOKE-THROUGH → IMPORT**. Password managers
sit at a fixed point in it:

| Mode | Available for PMs? | Why |
|---|---|---|
| MINT | **Never** | No provider-native short-lived derived-token path ⇒ `422 unmintable` (ADR 0049 §3). There is no fallback that decrypts a stored credential to satisfy a helper |
| INVOKE-THROUGH | Yes — the default | Session is memory-resident: `secrecy::SecretBox`, zeroized on drop, TTL-bound, never on disk, never logged, never in argv |
| IMPORT | Yes — explicit and visible | `pass import-kdbx`, Pages importers. Marked as legacy-compat in the offer UI |

Discovery stays value-blind throughout: presence and source names only, no
values, no masked prefixes, no lengths, no credential test (a test is an
oracle — ADR 0047 §2), no network in any probe.

## Egress for user-configured servers

`crates/invoke-through`'s `EGRESS_RULES` is a static table (today: one row,
`github`, exact host matching). A consume-client dials a **user-supplied**
base URL — a self-hosted vaultwarden, a company Passbolt — which a static
allowlist cannot enumerate.

These clients are human-plane, run from `apps/cli` under a TTY, against a
URL the connection's owner configured. They **pin the configured host, require
https (loopback http only in tests) and refuse redirects in-crate**, mirroring
invoke-through's rules inside the provider crate rather than widening the shared
table. They do
not run in the daemon and give the agent plane no new outbound path. The
invariant preserved is "an agent cannot cause a request to a host the user
did not authorize"; a human typing their own vault's URL is that
authorization. For live Bitwarden imports, attachment downloads are limited to
the API origin. When the server uses a separate storage origin, the person can
authorize it with repeatable `--attachment-origin https://storage.example`
arguments. Match the complete scheme, host and port against a trusted
configuration; server-provided links are not authorization. Attachments on
other origins are counted as left behind. See ADR 0052 §7.

Live account imports attempt at most 512 attachments and retain at most
2 GiB of attachment ciphertext by default, with a 500 MiB per-file limit.
The person importing can set `--max-attachments` and
`--max-attachment-bytes` for a larger or smaller vault. A failed download
charges its reserved allowance because the server may already have sent data;
the report counts files skipped by limits and files that could not be
downloaded. Scratch files remain bounded by the byte budget and disappear
when the source is dropped. Imports do not merge accounts: choose adequate
limits before importing, since `--replace` replaces the prior account.

## Singleton endpoints

Three endpoints are machine-wide singletons and are never taken by default
(the first has no bridge in this checkout):

| Endpoint | Collides with | Policy |
|---|---|---|
| `org.freedesktop.secrets` (D-Bus name) | gnome-keyring, kwallet | Policy for the unbuilt Secret Service bridge: feature-gated + runtime opt-in; requested `DO_NOT_QUEUE`; on conflict, name the current owner and exit |
| `org.keepassxc.KeePassXC.BrowserServer` (UDS) | a running KeePassXC | Feature-gated + runtime opt-in; probe-connect first; takeover removes only a **verified-dead** socket. Prefer stdio mode, which avoids the singleton entirely |
| Native-messaging manifests | the vendor's own host binary | Written only by an explicit `opensesame bridge install …` — the install *is* the approval ceremony |

## Manual interop smoke test

Not automated (each step needs a third-party client), and not part of
`npm run verify`. Run it before claiming a bridge works with real software;
record the result and the client versions in the PR.

Prerequisites: a temp sealed store with at least one entry carrying a
`url:` trailer line and a TOTP, and an `opensesame` build with the relevant
features on (`cargo build -p opensesame-cli --features browserpass,gopass,keepassxc`),
with the bridge link names created beside it (`opensesame helpers link`).

1. **KeePassXC opens an exported KDBX.**
   ```bash
   opensesame pass export-kdbx /tmp/smoke.kdbx --reveal
   keepassxc /tmp/smoke.kdbx     # or File > Open Database
   ```
   Expect: the database opens with the export passphrase; group paths,
   usernames, URLs, notes, custom fields, and the TOTP entry are all
   present and readable. A file that only *our* reader opens is a failed
   test, not a passed one — this is the guard on the upstream crate's
   experimental KDBX4 writer.

2. **The browserpass extension talks to our host.**
   ```bash
   opensesame bridge install browserpass --browser chrome   # or firefox
   ```
   Then, in the browser, open the browserpass extension on a page whose
   host matches the entry's `url:` trailer. Expect: `configure` succeeds,
   the entry is listed, and `fetch` fills the login. Expect **no** vendor
   `browserpass-native` binary to be involved.

3. **A stock keepassxc-browser extension pairs with the bridge in stdio
   mode.**
   ```bash
   opensesame bridge install keepassxc --browser chrome     # writes the
                                                            # native-messaging manifest
   opensesame bridge keepassxc pair                          # opens the window,
                                                            # prints the fingerprint
   ```
   In the extension, click Connect. Expect: `change-public-keys` succeeds,
   the extension prompts for an association name, the printed fingerprint
   matches what the CLI showed, and after confirming, `get-logins` on the
   matching URL returns the entry and `get-totp` returns a current code.
   Then verify the refusal path: run `associate` again **without** an open
   pairing window and expect it to be rejected.

4. **`bao kv get` reads through the KV v2 facade.**
   ```bash
   # gateway started with the facade flag on (default is off)
   VAULT_ADDR=http://127.0.0.1:8787 VAULT_TOKEN=<operator token> \
     bao kv get -mount=secret <path>
   ```
   Expect: the `{data:{data,metadata}}` envelope, a receipt recorded for
   the read, and — with the flag off — a `404`, not a `401`, because the
   routes are not mounted at all.

5. **Conflict detection is honest.** With KeePassXC running, start the
   bridge in UDS mode. Expect a refusal that names the live owner, and
   expect KeePassXC's own browser integration to keep working unchanged.

Related: [ADR 0052](../adr/0052-password-manager-ecosystem-bridging.md),
[ADR 0053](../adr/0053-pm-bridge-binaries.md),
[`docs/research/competitors/keepass.md`](../research/competitors/keepass.md),
[`docs/research/competitors/passbolt.md`](../research/competitors/passbolt.md),
[`docs/research/competitors/1password.md`](../research/competitors/1password.md),
[`docs/research/competitors/bitwarden.md`](../research/competitors/bitwarden.md),
[connection-broker.md](connection-broker.md).
