# scripts/

The implementations behind `npm <task>`, grouped by what they guard. Run them
through the `package.json` script rather than directly, so the environment and
arguments match what CI and the hooks use. Entry points find the repository
root from their own location, so they also work from any working directory
(`test/2password-parity-native-build.sh` is the exception and assumes the
repository root).

| Folder | What lives there | Run by |
|---|---|---|
| [`quality/`](quality) | Structural gates and linters | `npm run quality`, `npm run lint`, `npm run lint:design`, `npm run lint:anti-slop`, `npm run docs:index` |
| [`audit/`](audit) | One gate per security scanner or proof tool | `npm run audit:*` |
| [`fuzz/`](fuzz) | cargo-fuzz and Jazzer.js passes | `npm run audit:fuzz*`, `npm run test:fuzz*` |
| [`test/`](test) | Cross-cutting suites, smoke tests and evidence gates | `npm run test:*`, `npm run verify:*`, `npm run verify` |
| [`mtls/`](mtls) | The optional-mTLS suites and their pinned fixtures | `npm run test:mtls*` |
| [`wallet/`](wallet) | Wallet spending-authority harness ([README](wallet/README.md)) | `npm run wallet:*` |
| [`release/`](release) | Pages release, the release kit's archives, commit-signature check, signed-stack replay, connector and marketplace pins | CI, Deploy Pages, a terminal ([README](release/README.md)) |
| [`dev/`](dev) | Local development launchers and git hook setup | `npm run dev:cli`, `dev:host`, `dev:daemon`, `dev:live-nats`, `npm run setup:hooks`, `npm run dev` -w @opensesame/pages |
| [`metrics/`](metrics) | Engineering system metrics collector ([definitions](../docs/contributing/engineering-system-metrics.md)) | `npm run metrics:engineering`, the weekly Engineering system metrics workflow |
| [`security/`](security) | Exposure policy, the cryptographic bill of materials, advisory gates and dependency regressions | `npm run audit:exposure`, `npm run audit:crypto-cbom`, `npm run audit:osv`, `npm run quality:test` |
| [`lib/`](lib) | Pure logic shared by the entry points, with Vitest tests beside it | `npm run quality:test` |

Keep an entry point thin: parse arguments, call into `lib/`, set the exit
code. Logic that deserves a test goes in `lib/`, where `npm run quality:test`
runs it.

`npm run verify:auth-formal` checks the pinned Lean authentication model and
compares its generated cases with the Identity API functions. The toolchain,
coverage, assumptions, and limits are in [formal authentication and
authorization verification](../docs/security/formal-auth-verification.md).

Install the Git hooks with `npm run setup:hooks`. Before a push, the mandatory
formal gate reads the actual ref updates and runs suites when registered
implementation paths occur in the pushed changes. A suite can also register a
reviewed Cargo.lock dependency projection; the suite runs when its resolved
graph changes. This lockfile projection conservatively includes inactive
optional, development, and target-specific dependencies. See the
[projection contract](security/cargo-lock-projection.md). The mappings and commands are
in [`proof-registry.json`](../spec/formal/proof-registry.json) and must match the
declarative [`proof-requirements.json`](../spec/formal/proof-requirements.json).
The gate inspects policy changes and their parent snapshots in the pushed
history: a changed implementation cannot lose a mapping or an incoming proof
and command by reverting policy metadata. Pre-policy registry history still
participates in selection. Push changes to a suite's proof-file mappings or command
separately from changes to its mapped implementation. Renames, deleted paths, and changes later reverted
are included; deleting a remote ref alone does not run a suite. Metadata-only
and proof-only changes also do not run suites. A proof-bearing push must use a clean worktree checked
out at the target commit; push different target commits separately. The gate
fails closed if history or proof files are unavailable. `OPENSESAME_PREPUSH=off`
skips optional checks but does not skip this gate. Release qualification runs
all registered suites, including their shared axiom-control test.

## quality/ — `npm run quality`, `npm run lint`

| Script | Task | Checks |
|---|---|---|
| `quality-gate.mjs` | `quality:gate` | File size (400 lines) and complexity, ratcheted against [`tools/quality/quality-baseline.json`](../tools/quality/quality-baseline.json). `--update` tightens the ledger. |
| `package-metrics-gate.mjs` | `quality:packages` | Dependency cycles, phantom dependencies, stable-dependencies and reuse debt across packages and crates. |
| `app-core-boundary.mjs` | `quality:app-core` | `app-core` / `vault-core` reach into no app, platform global or cycle ([ADR 0133](../docs/adr/0133-shared-app-core.md)). |
| `log-hygiene-gate.mjs` | `quality:log-hygiene` | `console.*`, hand-built `pino(...)`, direct stdout/stderr writes and tracing subscribers without the scrubbing writer, ratcheted against [`tools/quality/log-hygiene-baseline.json`](../tools/quality/log-hygiene-baseline.json) ([ADR 0157](../docs/adr/0157-logs-and-events-carry-no-secrets.md)). |
| `anti-slop-gate.mjs` | `lint:anti-slop` | Strict Oxlint anti-slop over the repository, ratcheted against [`tools/quality/anti-slop-baseline.json`](../tools/quality/anti-slop-baseline.json); an unused disable directive always fails. |
| `bundle-budget-gate.mjs` | `quality:bundle` | Built bundle sizes against [`tools/quality/bundle-budgets.json`](../tools/quality/bundle-budgets.json). |
| `ts-coverage-gate.mjs` | `test:coverage:ts` | TypeScript coverage floors, per package and overall. |
| `lint-changed.mjs` | `lint` | Biome over files changed since `origin/main`. |
| `design-lint.mjs` (+ `design-lint-{copy,corners,failures,hints,ink,layout,sheets,verbs}.mjs`, `prose-lint.mjs`) | `lint:design` | Word-verb buttons, status pills, explainer captions, in-page failure boxes, round corners, red control ink, confirmation-sheet shapes, key placement and field widths ([docs/design/controls.md](../docs/design/controls.md)). |
| `docs-index.mjs` | `docs:index` | Regenerates the ADR, security-audit and evidence indexes; `--check` fails when they are stale. |

## audit/ — `npm run audit:*`

One `*-gate.sh` per tool: `cve-lite`, `ast-grep-security`, `clippy`,
`osv-scanner`, `cargo-audit`, `gitleaks`, `betterleaks`, `semgrep`, `deepsec`, `daemon-deps`
(the daemon's dependency budget), `plugin-boundary` (the default binary and the
daemon reach no plugin crate), `kani` (bounded proofs), `miri` (undefined
behaviour) and `shuttle` (concurrency). The gates that produce a report
(`cve-lite`, `ast-grep-security`, `clippy`, `osv-scanner`, `cargo-audit`,
`gitleaks`, `betterleaks`, `semgrep`) write it to a fresh private directory outside the
checkout (`OPENSESAME_AUDIT_DIR`, default under `$TMPDIR`) and print its path;
the others report on the terminal (`deepsec` keeps its state under
`.deepsec/`). What each tool covers and why it was chosen:
[docs/security/tooling-evaluation.md](../docs/security/tooling-evaluation.md).

## fuzz/

| Script | Task | Runs |
|---|---|---|
| `fuzz-pr-gate.sh` | `audit:fuzz` | Short cargo-fuzz pass over [`tests/fuzz/cargo`](../tests/fuzz/cargo). |
| `fuzz-batch.sh` | `audit:fuzz:batch` | Long cargo-fuzz batch over every target. |
| `jazzer-gate.sh` | `test:fuzz`, `test:fuzz:batch` | Jazzer.js over [`tests/fuzz/jazzer`](../tests/fuzz/jazzer). |

## test/

| Script | Task | Runs |
|---|---|---|
| `battle-test.sh` | part of `verify` | The cross-plane battle test. |
| `task-security-battle-test.sh` | `test:task-access` | Task-access engine under attack scenarios. |
| `nats-dogfood-test.sh` | `test:nats-dogfood` | TaskBus against a real `nats-server`. |
| `live-fixtures.sh` | `test:live-fixtures` | The nats-server pin, an ntfy built from pinned upstream source, and `live-turn` (`scripts/test/live-turn`, pion/turn over UDP, TCP and TLS), for `verify:live-join`'s carriers and TURN walks. |
| `connect-preflight.mjs` | `test:connect-preflight` | Every connector's real endpoints, read-only: OAuth authorize and discovery, MCP metadata, API-key verify ([ADR 0147](../docs/adr/0147-connector-plans-and-user-token-proof.md)). Logic in `lib/connect-preflight.mjs`. |
| `live-stack-test.sh` | `test:live-stack` | Live OpenFGA, OpenBao and gateway (start them with `dev/start-native-deps.sh`). |
| `authority-fabric-gate.mjs` | `test:authority-fabric` | The general-authority verification gate: resolves every scenario in the registry against what is wired, runs the tests that exist and writes its temporary report under `work/evidence/general-authority/authority/cross-platform/`. |
| `bitwarden-oracle-test.sh` (+ `bitwarden-hub-client.mjs`) | `test:bitwarden-oracle` | The pinned official `bw` CLI and SignalR client against the `bitwarden-compat` surface ([ADR 0141](../docs/adr/0141-bitwarden-compatible-server.md)); fails, never skips. |
| `2password-parity.mjs` (+ `2password-*.test.ts`) | `test:2password-parity` | Rebuilds and exercises every contract declared in `spec/conformance/2password-parity.json`. |
| `plugin-boundary-negative-control.sh` | `test:plugin-boundary` | Points `audit/plugin-boundary-gate.sh` at the plugin crate itself; the gate must fail. |
| `tailnet-sync-real-tailnet.sh` | `test:tailnet-sync:real` | Tailnet vault sync over a real tailnet ([ADR 0144](../docs/adr/0144-tailnet-vault-sync.md)). |
| `mobile-android.sh`, `mobile-android-apk.sh`, `mobile-apple.sh`, `mobile-changed.sh` | — | The native mobile checks CI runs: JVM crypto/FFI tests and an Android build, the assembled APK, Swift crypto tests, and whether a diff reaches them. |
| `rust-lint-contract-test.sh` | `test:rust-lint` | The rustfmt/Clippy wiring itself. |
| `verify-key-protection.mjs` | `verify:key-protection` | Vault key-protection gate. |
| `verify-customer-vault-browser.mjs` (+ `customer-*-browser-checks.mjs`) | `verify:customer-vault-browser` | Real-Chromium WebCrypto and OPFS regression for customer vault segmentation. |
| `customer-sdk-live.mts` | — | Live public-SDK regression; needs a loopback Host fixture and its synthetic operator token. |
| `verify-sops-*.mjs` | `verify:sops-*` | SOPS wire compatibility: browser, conformance vectors, live cloud KMS. |
| `sops-evidence.mjs` | — | Merges the three SOPS gates' results into their evidence bundle. |
| `pepper-position-reference.py` | — | Writes `spec/conformance/pepper-position-vectors.json` from Python's own slicing; `--check` only compares the file on disk ([ADR 0174](../docs/adr/0174-the-pepper-is-the-persons-and-passwords-are-produced-by-one-facade.md)). |
| `env-spec-dev-smoke.sh`, `wasm-client-core-smoke.sh` | — | Smoke tests for env-spec resolution and the Wasm client core (the second runs inside `battle-test.sh`). |

## mtls/ — `npm run test:mtls*`

| Script | Task | Runs |
|---|---|---|
| `mtls-test.sh` | `test:mtls` | Native transport-security and TypeScript contract suites; no fixtures. |
| `mtls-integration-test.sh` | `test:mtls:integration` | Against pinned `nats-server`, OpenBao, SPIRE and Caddy; fails, never skips, when a fixture is missing. |
| `mtls-browser-test.mjs` | `test:mtls:browser` | Playwright client certificates against the Identity API's TLS listener, plus the static origin and the Transport page with no certificate. |
| `mtls-fixtures.sh` | `test:mtls:fixtures` | Fetches and sha256-verifies the fixtures under `.cache/mtls-fixtures/`. |
| `mtls-static-imports.mjs`, `mtls-required-packages.txt` | inside `mtls-test.sh` (the list also gates `mtls-integration-test.sh`) | No browser package imports `node:tls`; the packages every mTLS run must cover. |

## release/

| Script | Used by |
|---|---|
| `check-pr-signatures.mjs` | CI: every commit on a pull request is signed. |
| `check-pr-grok-commits.mjs` | CI: every introduced PR commit is GitHub-verified and agent-attributed. |
| `pages-release.mjs` | Deploy Pages: stamps `release.json` and verifies the live site serves that exact build. |
| `deploy-pages.sh` | Manual fallback publisher for Pages. |
| `pin-connect-services.mjs` | Re-pins [`spec/connectors/connect-services.json`](../spec/connectors/connect-services.json): Vercel Connect's public service registry and each MCP server's live OAuth discovery (`lib/oauth-discovery.mjs`). |
| `pin-marketplace.mjs` | Re-pins the SHA-256 of every item type in [`.opensesame/marketplace.json`](../.opensesame/marketplace.json). |
| `land-signed-stack.mjs` | Replays a local branch stack as GitHub-verified commits ([README](release/README.md)). |
| `kit-archive.sh` | Release kit: packs the binaries and the bundled bridge into reproducible archives and writes `SHA256SUMS` ([docs/operators/release-kit.md](../docs/operators/release-kit.md)). |
| `tag-check.sh` | Release kit: refuses a tag that is not the workspace version or not on `main`, and peels an annotated tag to its commit, before any build starts. |

## dev/

| Script | Used by |
|---|---|
| `setup-hooks.sh` | `npm run setup:hooks`: points git at [`.githooks/`](../.githooks). |
| `dev-cli.sh`, `dev-host.sh`, `dev-daemon.sh` | `npm run dev:cli`, `npm run dev:host`, `npm run dev:daemon`: the native CLI, the Host API and the daemon from source, after sourcing `local-env.sh`. |
| `local-env.sh` | Sourced by the three launchers above: the development environment they share. |
| `pages-dev.sh` | `npm run dev`: -w @opensesame/pages the app with Host, Identity and mock IdP behind it. |
| `start-native-deps.sh` | User-space OpenFGA and OpenBao for `test:live-stack`, no root. |
| `connect-dev-proxy.mjs` | Local HTTPS front door for Connect OAuth callbacks ([the app's relay](../apps/pages/server/README.md)). |
| `validate-tailscale-pairing.sh` | Checks a running daemon's health report for Tailscale Serve pairing prerequisites. |
| `live-nats-operator.ts` | `npm run dev:live-nats`: a nats-server configuration in operator mode whose credentials live sessions mint, and the account signing key for Routes ([ADR 0167](../docs/adr/0167-nats-live-session-route.md)). |

## security/

| File | Used by |
|---|---|
| `settings-snapshot.mjs`, `settings-diff.mjs`, `settings-archive.mjs` | `security.yml` job `repository-settings`: records the rulesets, environments and repository state a read-only token can see, and fails when one changed since the previous record. See [change alarm](../ops/github/README.md#change-alarm). |
| `assert-no-advisories.mjs` | `audit:osv` and `audit:cve-lite`: accept only an empty findings report; every advisory and malformed report fails the gate. The removed `braces` and `node-forge` dependencies and the former Glob and Minimatch backports have no advisory exceptions. |
| `exposure-matrix-gate.mjs` | `audit:exposure`: checks reviewed observer/artifact combinations and source fingerprints. Commit hooks use `--staged`; push hooks use `--push-refs`; CI uses `--ref HEAD`. See [the review workflow](../docs/security/exposure-matrix.md). |
| `crypto-cbom-gate.mjs` | `audit:crypto-cbom`: checks [`spec/crypto/cbom.json`](../spec/crypto/cbom.json) (unique registry ids, status, callers) and fails when `Cargo.lock` or `package-lock.json` adds a crypto package the bill does not name. CI runs it in the changes job, next to exposure. |
| `patched-dependencies.mjs` | `patches:build`, `patches:verify`: builds each tarball under [`patches/vendor/`](../patches/README.md) from the published package plus its patch, and proves a committed tarball is exactly that. `patched-dependencies.test.mjs` checks, without the network, that the lockfile installs the patched code. |
| `*.test.mjs` | `quality:test` (`node --test scripts/security/*.test.mjs`): advisory gate, removed-dependency and ADB transport regressions, and the `js-yaml`, `shell-quote`/`source-map-js` and `simple-git` upgrades ([`patches/simple-git-parser-residual.md`](../patches/simple-git-parser-residual.md)). |

## Adding a script

Put it in the folder for what it guards, derive the repository root from its
own path (`$(dirname "$0")/../..` in shell, `resolve(dirname(fileURLToPath(import.meta.url)), "../..")`
in Node), give it a `package.json` task, and add a row above.
