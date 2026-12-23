# Host source-trust history specification

This suite is registered in the pre-push policy on this branch. On commit
`0f964aa7`, the integrated check passed 25 pinned Lean theorem signatures,
21 generated cases, and 77 Linux tests in 16 groups, including the offline
operator action, a real Host startup, and the focused PEM collision witness.
No live database migration or initialization has been performed.

## Security requirements and evidence

| ID | Required behavior and implementation | Model property and evidence |
|---|---|---|
| HIST-I1 | A missing record cannot authorize recovery or a union. Only an explicit complete attestation can create an absent record; it cannot overwrite an existing one. [`source_history.rs`](../../../crates/gateway/src/transport/source_history.rs), [`coordinator.rs`](../../../crates/gateway/src/transport/source_history/coordinator.rs), and [`serve.rs`](../../../apps/cli/src/serve.rs). | `unattested_initialization_refused`, `existing_history_not_replaced`, `missing_history_cannot_union`; real SQLite, offline CLI and Host process startup cases. |
| HIST-U1 | Successful compare-and-set union retains earlier and added names. Stale comparison cannot overwrite a concurrent winner; revision does not decrease. | `stale_compare_changes_nothing`, `prior_name_survives`, `successful_compare_adds_name`, `revision_does_not_decrease`, `retry_preserves_both_writers`; nine Lean-generated cases compared to the SQLite store, plus contention, deletion, durability-setting and restart tests. |
| HIST-P1 | A seeded manager refuses locally supplied bundles for reserved names, including after a source-owner handoff. A new source reserves names before waiting for durable union. | `reserved_name_not_added_by_local_update`, `pending_name_stays_blocked_after_handoff`; real manager and fake Workload API tests. A Host transition case exercises source removal, restart, PEM, managed identity and bindings-only startup. |
| HIST-A1 | Publication requires an acknowledged history write and the same source owner and epoch; wall and monotonic write bounds are exclusive. A provisional generation remains bounded until owner-scoped finalization. | `no_publication_without_receipt`, `stale_owner_or_epoch_does_not_publish`, `elapsed_wait_does_not_publish`, `elapsed_provisional_generation_not_usable`, `observed_provisional_expiry_cannot_finalize`; manager, paused-publication and failure-cleanup regressions. |
| HIST-C1 | Within one process, a manager and started writes hold exclusive ownership. An unresolved aborted write poisons the owner until restart. Detached work has bounded capacity. | `pending_write_blocks_reconstruction`, `retirement_does_not_forget_a_pending_write`, `unknown_write_outcome_fences_successor`, `saturated_write_capacity_refuses`; four model-driven coordinator cases and SQLite worker, cancellation and saturation tests. |
| HIST-F1 | On the supported Unix filesystem, cooperative file-backed Hosts and the offline initializer claim one process-lifetime file lease before opening SQLite. A second claimant is refused. | `occupied_file_claim_refused`, `unrelated_exit_preserves_file_owner`; two Lean-generated claims, same-process and real Host/initializer contention controls. The model assumes one correctly identified filesystem resource and cooperative OS locking. |
| HIST-E1 | A newer **observed** source event supersedes a pending candidate. A denial or reduction withdraws as required; saturation or history failure withdraws and reconnects for a fresh replay. | `observed_event_supersedes_prior_result`; two Lean-generated cases and fake-stream tests for denial, reduction, late completion, saturation and recovery. |
| HIST-R1 | Stored-profile adoption quarantines reserved enabled names, preserves unrelated trust and rechecks the exact generation before installation. A generation change causes reconciliation even when the stored revision is unchanged. | `reserved_stored_name_is_quarantined`, `changed_generation_requires_reconciliation`, `stale_merge_cannot_replace_new_generation`; four model-driven adoption cases and lifecycle/status/rotation barrier tests. |

The 25 theorem signatures and proposition types are pinned in
[`required-theorems.lean`](required-theorems.lean); definitions are in
[`SourceTrustHistory.lean`](SourceTrustHistory.lean). On `b1016221`, the
integrated runner checked 25 theorem signatures, 21 finite correspondence
cases, and 76 Linux tests in 16 groups, including process-level lease and Host
startup cases. The added focused PEM witness passed separately; on 2026-11-24 the
complete suite was re-run with it on Linux (25 signatures, the finite
correspondence and 77 tests in 16 groups). Windows-only refusal cases remain
unrun.
Lean proves the stated abstract properties, not refinement of all Rust or
SQLite executions. A storage receipt is a trusted model input, not a Lean
proof of disk persistence. The finite tests, a lease, and a theorem are
different kinds of evidence.

This suite covers durable reservations and their adoption by the Host's
generation manager and stored-trust lifecycle. Its Host-process case exercises
bindings-only startup and an ordinary HTTP endpoint; it does not prove that a
secure listener or request guard enforces the selected trust. The separate
[source-lifetime](../source-lifetime/README.md) and
[peer-domain](../spiffe-peer-domain/README.md) suites state their own listener
and peer-verification properties and limits.

The persistent record, coordinator, and file lease belong to this history
contract; the other suites do not claim persistence across manager or process
restart. Conversely, TLS client/server configuration, signing and request
guards, and source-bundle selection are covered by those other suites rather
than this history selector. The Host boot entry remains an input here because
the process regression exercises its plain serving path.

## Assumptions and limits

The operator must attest the complete historical set; software cannot recover
unknown names accepted by an older binary. Startup cannot automatically treat a
missing record as empty or recreate it from a saved input file. The separate
[operator procedure](../../../docs/operators/source-trust-history.md) describes
fresh install and upgrade; all other Host processes and writers must be stopped
before attestation. The one-shot property lasts while the row exists. Explicit
reinitialization after deletion and deletion/recreation of identical bytes are
not detected.

All managers in one process must be created through the consuming startup
permit, and raw in-process store APIs and other trusted callers must not bypass
it. The manager retains the permit across its Arc lifetime; started SQLite
workers retain it until an outcome. A completed SQLx future is assumed unable
to mutate the database later. The process-local slot serializes all Host
databases in that process. The separate file lease fences cooperative current
Hosts and initializers using the same supported database path and lock directory;
it is retained until the process exits, even after a failed startup or teardown.
A process cannot claim that same file again without restarting. This is not a
distributed lock for older binaries, raw SQLite users or noncooperative writers.
The Bitwarden import and `sync rebind-legacy` CLI commands also open the Host
database without this lease; their current operations write other tables and
can run normal migrations. Their continued separation from trust history and
profiles is a trusted-writer assumption, not a proved property.
Configured transport and offline initialization fail closed on Windows until
the corresponding file-identity lease is validated; an unconfigured Windows
Host keeps its previous behavior. The Windows-only CLI controls in
[`entry_startup.rs`](../../../apps/cli/tests/entry_startup.rs) cover both startup
paths and initializer refusal, but have not been run on a Windows runner.
The operator must use a trusted local filesystem and directory, without database
or lock replacement or file-only bind aliases. The implementation does not
prove the inode behind each SQLx pool connection. A process restart assumes the
prior process and its database work have ended.

The reservation applies to bundles in the Host's generation manager. The
trusted-ingress originating-client PEM bundle is constructed separately and
is not checked against source history, even though its forwarded evidence has
the textual profile name `originating-clients`. Source ownership must not be
inferred from that text alone. Current certificate-bound token and enrollment
budget checks use the originating leaf thumbprint; service binding uses the
direct ingress. Any future consumer that relies on the originating profile
name needs separate review. The model does not prove isolation for that
independent evidence path.

The record must remain the same continuously trusted store. A restored older
backup, a different previously initialized database, or an external write may
lose names. An independent continuity/rollback witness or separately reviewed
complete-union migration is required to cover those cases; neither is provided
here. Each read and write checks the same SQLite connection for a persistent
journal and `synchronous` at least FULL. A close/reopen test is not a process
kill, power-loss, filesystem-flush, or rollback test; SQLite, the driver and
filesystem must honor their documented contracts.

The stream model begins when an event is observed by the source task. It does
not bound remote event delivery, task scheduling, or a checked operation after
its last local check. Use-time fences still bound accepted material. Recovery
after a history failure depends on scheduling, the Workload API replaying its
snapshot, and storage availability; the model does not prove liveness.

Quarantining stored names is conservative. PUT refuses even an unchanged
enabled quarantined name; an operator must remove or disable it before editing
another profile, subject to the existing binding-removal guard. A deployment
bundle that collides at initial startup prevents the management endpoint from
starting and needs an offline cleanup or reviewed namespace migration. Trust
status samples the stored revision, applied epoch and serving generation
separately, and is not a cross-replica atomic revocation decision. A canceled
PUT can commit the store before local activation; remote changes and later
refresh are eventually consistent.

## Reproduction and remaining checks

`bash spec/formal/source-trust-history/verify.sh --model-only` checks the independent
theorem signatures and allowed axioms and emits finite traces. `verify.sh`
checks those traces and named real-code tests with pinned local Lean and Rust
toolchains. It also runs the runtime, offline CLI, and real Host-process startup
tests. The integrated Linux run passed on `b1016221` after the lint changes,
but must be repeated after adding the focused PEM witness.
The Cargo freshness check preserves the caller's Cargo network policy.
When offline mode is selected, it refuses an environment whose required
dependencies are not cached. It also refuses a repository-local standalone
dependency when its locked metadata cannot be resolved; it does not create or
update that dependency's lock.
It compiles declared repository-local targets, checks Cargo's
no-run artifact records and workspace compiler log, rechecks reviewed inputs,
and then executes the same ordinary Cargo command. It clears `RUSTC_WRAPPER`
only in its child processes. This relies on a trusted pinned Cargo/rustc
toolchain, reviewed Cargo configuration and runner metadata, and no concurrent
source, configuration or target-cache mutation between checks. It does not
establish that older proof suites already pin every Cargo configuration input.
The common helper's interrupted-build and same-path replacement regressions
passed separately.
`python3 -I spec/formal/source-trust-history/negative-controls.py` is a
scratch-copy mutation runner. It leases a worktree-specific scratch location,
authenticates the baseline coverage, binds
exactly one declared source replacement to a temporary coverage record, and
requires the targeted test to pass before and after while the mutant fails at
the specified assertion. The first eight implementation mutations and restored
baselines passed on `b1016221`. The ninth initially failed at an earlier
assertion; after adding a focused PEM witness, the final three controls used the
same scratch and witness functions and passed with restored baselines. The
production implementation did not change between those runs. This is split
evidence rather than one uninterrupted run on the updated tree; independent
review remains pending. The scratch runner explicitly selects offline Cargo
and therefore needs its dependencies cached in advance.
One private checkout per worktree can remain after a run; the next lease
cleans it only after outstanding lock holders have exited.
Pass `--drift-only` to run just the source, migration-module grammar and
inventory, Cargo-target, and build-script drift controls without invoking Cargo.

The real change-filtered pre-push invocation on `0f964aa7` passed its first
five selected suites, including live NATS tests, but rustc could not create a
thread during the final history suite because the environment had exhausted
process capacity. The full history suite passed separately on the same commit.
Before shipping, repeat the complete pre-push invocation in an environment with
enough process capacity and complete independent review. The staged exposure
matrix has passed.
The registry, requirements, independent minimum, and affected source mappings
include this suite. Native-Git tests cover selection for implementation
changes, including reverted pushed changes, while proof-only changes do not run
suites. Registering files or observing passing finite tests does not itself
establish implementation-to-model refinement.

The registered command is `npm run verify:source-history-formal`,
running this suite's `verify.sh`. Its implementation mapping must cover the
offline CLI and Host startup, SQLite history and owner coordination, source
publication and supersession, manager reservations, stored-trust reconciliation
and status, and their reviewed module, configuration and migration inputs.
The command tests the CLI, gateway, SPIFFE and transport crates, so its lock
projection must use the CLI root and the successor policy's multipackage
workspace projection. Pin the complete local manifest closure, its ancestor
workspace manifests, and corresponding optional build scripts; reject missing,
ambiguous or unsupported dependencies instead of treating them as unchanged.
The independent target inventory fixes the directly reviewed library roots,
the `opensesame` binary and four named integration tests. A rehashed manifest
cannot redirect one of those targets to a different file.
The Host opens its database by running the embedded migration list before
loading history. Pin `crates/storage/src/migrations.rs` and every SQL file it
currently includes. The drift checker consumes the entire module as a strict
literal-list grammar and compares its ordered paths to an independent inventory;
alternate expressions or other unparsed declarations fail closed until reviewed.
A separate trusted pin covers the storage crate root, where module redirection
or macro shadowing could otherwise change how that grammar is compiled.
A new SQL file that is not included in the list is not executed.
The lock closure is conservative about inactive optional, development and
target-specific dependencies. It is not an exact active-feature build graph.
The historical selector reads policy and manifests as data, while the trusted
controller verifies the runner and helper provenance. Native-Git regressions
must cover a mapped edit, an edit later reverted, an unrelated change, and a
proof-only change, including preservation of successor suites on restack.

## Review log

2026-11-22 (#2680, session-revocation lineage): `crates/storage/Cargo.toml` adds the test-only `tempfile` dev-dependency. Its only effect on `Cargo.lock` is one dependency edge, which is why the lock projection was re-recorded; it was checked against main's lock. `crates/storage/src/lib.rs` declares `pub mod host_membership` (withdrawal-fence queries) and checks and applies each migration version inside one `BEGIN IMMEDIATE` transaction, so two Host replicas cannot both apply it. `migrations.rs` appends 0060-0062 (Host membership withdrawals, native authority tables, pairing membership revision). None touches source-trust history tables. They are added to the checker's inventory, and the migration-root pin moves with a recorded review. `apps/cli/src/main.rs` validates the device authorization response through `device_login_authorization::validate`. That accepts only an HTTPS URL, or loopback HTTP, with no credentials, query or fragment, and a complete link with the same origin and path carrying exactly the issued user code. It also drops the printed operator-token curl hint, so the terminal no longer names a privileged approval path. `app_state.rs` and `config.rs` add the configured client app URL. Source-trust history is unchanged.

2026-11-23 (#2680, merge of main 7ab65ea1 / #2898): main's `0060_invocation_budget_claims` keeps its number; the session-revocation migrations are renumbered `0061_host_membership_withdrawals`, `0062_host_native_authority` and `0063_pairing_membership_revision` with unchanged SQL bytes, and `crates/storage/src/migrations.rs` lists all four in that order. They are added to `MIGRATIONS` here, to `STORAGE_MIGRATIONS` in `scripts/security/formal-proof-source-history.mjs` and to the source-history implementation lists in `spec/formal/proof-registry.json` and `proof-requirements.json`. 2026-11-23 (#2680, merge of main 7ab65ea1 / #2898): `crates/gateway/src/app_state.rs` is the branch's reviewed bytes plus only main's two-argument `load_wasm_connectors` call. `Cargo.lock` is the union of both sides' edges (main's audit `hex`/`hkdf`/`hmac` and broker `sqlx` dev edges, the branch's storage `tempfile` dev edge; no new package or version), so the lock projection was recomputed for the merged graph.

2026-11-23 (RustSec fix, branch claude/rustsec-url-chrono): crates/connection-broker/Cargo.toml only drops `oauth2 = { workspace = true }` (the root workspace pin goes too); oauth2 was used solely for random PKCE verifier and OAuth state generation, now 32 OS-CSPRNG bytes base64url-encoded in flow::pkce. Removing it takes oauth2 5.0.0, chrono 0.4.45 (RUSTSEC-2026-0543, unmaintained), iana-time-zone 0.1.65, iana-time-zone-haiku 0.1.2, android_system_properties 0.1.6 and windows-core/-implement/-interface/-result/-strings out of Cargo.lock; url 2.5.8 -> 2.5.9 (RUSTSEC-2026-0592) and form_urlencoded 1.2.2 -> 1.2.3, reviewed as registry source diffs: url's blob: origin now takes the inner origin only for http, https and file (the stack-overflow fix), the path percent-encode set adds `^`, a backslash is no longer a host delimiter for non-special schemes, file-host drive-letter stripping and root double-dot handling follow the WHATWG URL Standard; form_urlencoded clamps an out-of-range start position instead of panicking; percent-encoding stays 2.3.2. The opensesame-cli lock projection loses exactly those 12 packages and gains url 2.5.9 and form_urlencoded 1.2.3 (761 -> 751 nodes); every other change only retargets an existing edge to the new url or form_urlencoded. The CLI workspace projection changes only by removing workspace.dependencies.oauth2. No modeled source, transition, guard or persistence changed, so the model needs no change; the recorded hashes are recomputed for the reviewed bytes and the base revision is unchanged. Each previous hash was first confirmed to match the pre-change lock and manifests. Executed: cargo test -p opensesame-connection-broker --lib (572 passed), opensesame-gateway --lib (1257 passed, 10 ignored), opensesame-spiffe-source (104 passed, 3 ignored); cargo clippy --workspace --all-targets -D warnings and cargo fmt --check clean; osv-scanner reports no lockfile advisories. Lean suites not run here (no Lean toolchain).

2026-12-22 dependency review: async-nats 0.52.0 -> 0.53.0, read as a crates.io source diff: any TLS setting now requires TLS for every server, a discovered server is verified against a trusted name, servers are taken only from the INFO received inside TLS, and a WebSocket URL uses the client's own TLS handshake. The task bus already sets require_tls, tls_client_config and ignore_discovered_servers on every TLS profile, so these rules only add refusals. The configured rustls ClientConfig is still used as given for each handshake, so the one-shot verifier of an injected session is unchanged, and max_reconnects still counts server selections and resets on success. Also regex-automata 0.4.18 -> 0.4.19 and regex-syntax 0.8.11 -> 0.8.12 (canonicalization, panic and serialized quit-set fixes), and shuttle 0.9.9 -> 0.9.10 with shuttle-engine 0.1.7 -> 0.1.8 (frees finished stacks earlier and adds a scheduling point to contended semaphore releases). Other changes in the graph: jsonwebtoken 11.1.0 -> 12.0.0 (drops pem; reviewed in docs/security/evidence/2026-11-30-dependabot-2972-jsonwebtoken-12.md), aws-smithy-runtime-api 1.21.0 -> 1.22.0 (a default read timeout behind a newer behavior version), regex 1.13.2, clap 4.6.10, uniffi 0.33.0 (authenticator bindings, behind its ffi feature) and wasmtime 51.0.0 with its cranelift and wit crates (the Wasm connector sandbox). wasmtime, clap and uniffi were reviewed by use, not by reading their source: no source-trust, transport or SPIFFE path calls them. Manifests: crates/connection-broker/Cargo.toml moves only the aws-smithy-runtime-api pin; crates/authenticator-core/Cargo.toml moves uniffi to 0.33.0 and enables its macro-scaffolding feature, which 0.33 needs to export the three binding functions. crates/uds-authn/Cargo.toml moves nix 0.31.3 -> 0.32.0; the PeerCredentials socket option it reads is unchanged on Linux and macOS. The workspace projection changes only by the workspace versions of async-nats, jsonwebtoken and wasmtime; the previous value was reproduced from the last reviewed manifests first. No modeled source, transition, guard or persistence changed, so the model is unchanged and the base revision stays. Executed 2026-12-22 with Lean 4.24.0 and Rust 1.99.0: npm run verify:source-history-formal passed. The scratch negative controls were not rerun.

2026-12-22 dependency review, second (#3037): Shuttle 0.9.10 -> 0.9.12 with shuttle-engine 0.1.10 and shuttle-std 0.1.7 (2 MiB default stacks, a waker of its own for a nested block_on, yield_now no longer wakes the running task, a scheduling point before an mpsc disconnect) changes the test scheduler only. tokio 1.54.1 -> 1.55.0 leaves watch, mutex, notify, timeout, abort and task state byte-identical; a semaphore closed during an acquire now gets its permits back, and an interval re-registers its timer differently on the same schedule. serde 1.0.230, serde_json 1.0.157, rand 0.10.5, blake3 1.8.9, constant_time_eq 0.6.2, toml_parser 1.1.7 and the tracing crates change formatting, parsing limits, sampling helpers or instruction selection that these properties do not rest on. rustls 0.23.46 -> 0.23.49, read in full: a client may now send more than one key share, a server prefers post-quantum and then P-384 groups, a group that was not offered is still refused with illegal_parameter, an exhausted write key now surfaces as an error, and certificate verification, client authentication, resumption checks and early-data limits are unchanged apart from an added handshake-alignment check. This repository uses the ring provider, which has no post-quantum group, and keeps early data disabled. hyper 1.12.0 -> 1.13.1 and http 1.5.0 -> 1.6.0 frame requests more strictly. aws-lc-rs 1.20.0 adds zeroization and RSA key checks. tonic 0.14.10 reports a stream cut mid-message as INTERNAL, which the source policy already classes as an outage and not as a withdrawal. rcgen 0.14.12 moves the default test key from P-256 to P-384, so the in-memory SPIFFE issuer now signs with P-384. hyper-util stays at 0.1.21: 0.1.22 answers 400 to an HTTP/2 preface split after byte 12, which crates/transport-security/tests/limits.rs now covers. instant-acme 0.8.5 -> 0.8.6 pins P-384 in finalize(), which the gateway does not call; aws-sigv4 1.6.5 -> 1.6.6 replaces the empty-payload hash with an equal constant; pkcs12, p12-keystore, x509-cert, cms, ecdsa and lru were read at their call sites. wasmtime 51.0.2 with cranelift, and the wast crates, were reviewed by use, not by reading their source: no modeled path calls them. Manifests move only the instant-acme and aws-sigv4 pins. crates/transport-security/src/lib.rs gains only an expect(deprecated) attribute on provider(), because rustls 0.23.48 deprecates the ring provider for lacking post-quantum key exchange; the provider is unchanged. Changed sources were read as crates.io diffs, partly by a separate review agent; blake3's assembly, aws-lc-sys and tokio's fs, process, signal and io-uring modules were not read. The workspace projection changes only by the hyper-util bound; the previous value was reproduced from the last reviewed manifests first. No modeled transition, guard or persistence changed, so the model is unchanged and the base revision stays. Executed 2026-12-22 with Lean 4.24.0 and Rust 1.99.0: npm run verify:source-history-formal passed. The scratch negative controls were not rerun.

2026-12-22 dependency review, third (#3002): workload OIDC identities add an in-tree edge from the connection broker to opensesame-proof, which it calls to refuse weak issuer keys, and three optional dependencies (axum, opensesame-pki-core, x509-parser) behind the oidc-issuer-stand-in feature, which only the gateway's tests enable. All were already in the lock, so no version moved. crates/connection-broker/Cargo.toml and crates/gateway/Cargo.toml carry those lines; the workspace projection is unchanged, and no covered Rust source changed. No modeled transition, guard or persistence changed, so the model is unchanged and the base revision stays. Executed 2026-12-22 with Lean 4.24.0 and Rust 1.99.0: npm run verify:source-history-formal passed. The scratch negative controls were not rerun.

2026-12-22 dependency review, fourth (RUSTSEC-2026-0620 and RUSTSEC-2026-0662): curve25519-dalek 4.1.3 and 5.0.0 -> 5.1.0, which fixes an AVX-512 timing leak without changing a result. crypto_box, signatory, ed25519-dalek 2 and their RustCrypto generation leave the graph: this repository's crates move to nkeys 0.6.0, and async-nats gets upstream's own 0.4.5 revision on ed25519-dalek 3, with the same nkey encoding and Ed25519 signatures. p521 0.14.0 -> 0.14.1 and pin-project-lite 0.2.17 -> 0.2.19 are patch releases. crates/nats-callout, crates/task-bus and crates/xkeys/Cargo.toml move to nkeys 0.6.0 without its xkeys feature and use the new optional xkv1 feature of opensesame-xkeys, which adds crypto_secretbox, and crates/pm-bridges/Cargo.toml replaces crypto_box with it and x25519-dalek under the same keepassxc feature. crates/transport-security, its rustls version and its ring provider are unchanged. The workspace projection changes only by the nkeys patch entry. The history schema, migrations, transactions, database lease and naming rules did not change. The curve25519-dalek, nkeys and p521 diffs were read. No modeled transition, guard or persistence changed, so the model is unchanged and the base revision stays. Executed 2026-12-22 with Lean 4.24.0 and Rust 1.99.0: npm run verify:source-history-formal passed. The scratch negative controls were not rerun.

2026-12-22 dependency review (sfv, #3055): sfv 0.15.0 -> 0.17.0 replaces parse_item and parse_list with one typed parse; its byte-sequence decoder is unchanged. It brings ordermap 1.3.0 (a wrapper over indexmap, no unsafe code, no build script) and moves indexmap 2.14.2 -> 2.15.0 (added selection methods and faster shifting). Only crates/ingress-evidence uses sfv, to parse the RFC 9440 Client-Cert fields; it still parses as RFC 8941 and still refuses non-canonical encodings itself. The sfv parser diff and the indexmap release notes were read. No modeled transition, guard or persistence changed, so the model and the base revision stay.

2026-12-23 (stale proof registrations): scripts/security/formal-proof-source-history.mjs only adds crates/time, patches/vendor/keepass-0.17.0 and patches/vendor/sqlx-sqlite-0.9.1 to the registered CLI manifest list, with their build-script paths and the patches parent manifests. They were already in the CLI lock closure; without them the push gate could not compare the manifests and refused every push that touches Cargo.toml. The suite is now selected by more changes, never fewer. No model, runner, migration or source file changed.
