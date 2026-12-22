# SPIFFE peer domain and identity policy

A peer verified under a SPIFFE trust-domain bundle must chain to that bundle,
carry one canonical X.509-SVID in the bundle's explicit trust domain, and match
an exact SPIFFE ID service binding. DNS, non-SPIFFE URI and leaf-thumbprint
selectors cannot authorize a SPIFFE peer. The separately authenticated leaf
thumbprint still participates in revocation of the peer being bound. On a
forwarded request that bound peer is the ingress, not the originating client;
the originating client's CRLs and the ingress layer's deny hook are separate
controls. A forwarded assertion retains the already sealed ingress identity
policy.

`SpiffePeerDomain.lean` proves twelve independently pinned obligations about
abstract Boolean chain, domain and profile results, selector categories,
revocation, and a pure forwarding operation. Its 16 emitted selector vectors
are compared with real Rust `ServiceCaller` admission on sealed SPIFFE peers.
The actual TLS regression exercises real certificates, rustls verification and
peer attestation; separate tests cover a profile label distinct from its domain,
source-owned domain relabeling, outbound references, forwarded evidence, and
the existing forwarded-origin deny-hook regression. A live listener test also
passes sealed TLS evidence to `ServiceCaller::admit` and exercises exact-ID
bindings, separate leaf revocation, a thumbprint-only binding, and a wrong-domain
SVID with an otherwise matching binding. This composition is runtime evidence,
not a Lean proof of Rust refinement.
Both client-authenticating policies disable server session storage, TLS 1.3
tickets, and early data. A live rotation regression checks full handshakes,
old-connection denial, and new-domain recovery for TLS 1.2 and 1.3 under
both policies, for ordinary and source-owned generations. These are runtime
checks of the configured listener, not a formal proof of rustls session
semantics or a guarantee for standalone outbound client configurations.
The source-trust-selection suite separately models and tests the requirement
that a Host listener's selected source bundle names its configured domain.
The [negative controls](NEGATIVE-CONTROLS.md) exercise selected failures of
these boundaries and of the correspondence runner.

These theorems do not prove certificate parsing, cryptographic path validation,
all X.509-SVID requirements, the public attestation API's trusted-caller
assumption, Rust execution, or concurrency. The `verified` predicate takes
chain and SVID decisions as Boolean inputs; the vector correspondence covers
only the service-binding portion. The forwarding theorem is an abstract
identity function, with the production preservation path exercised separately
by tests. The durable history of source domains remains a different problem.

Run `python3 -I spec/formal/spiffe-peer-domain/test_drift.py` for scratch
workspace-projection, build-script, and forged-bytecode controls. The suite
checks its reviewed source bytes and Cargo configuration before executing Cargo.
The push hook assumes trusted execution metadata until its separate
runner-integrity guard is installed.

The runner uses the shared [Cargo freshness and scratch isolation
checks](../../../docs/security/formal-auth-verification.md) to prevent reuse of
another worktree's local artifacts under the documented toolchain and
concurrent-write assumptions. Source drift checks alone do not detect stale
compiled artifacts.

## Review log

2026-11-22 (#2680, session-revocation lineage): `crates/storage/Cargo.toml` adds the test-only `tempfile` dev-dependency. Its only effect on `Cargo.lock` is one dependency edge, which is why the lock projection was re-recorded; it was checked against main's lock. `crates/storage/src/lib.rs` declares `pub mod host_membership` (withdrawal-fence queries) and checks and applies each migration version inside one `BEGIN IMMEDIATE` transaction, so two Host replicas cannot both apply it. `crates/gateway/src/lib.rs` declares `native_authority` and `native_device`. Pending device codes moved from the in-process map to the Host store. The old `device_capacity_check_holds_the_map_lock` pact is replaced by `native_device::tests::device_capacity_check_holds_the_write_transaction`: the capacity count and insert in `native_device::create` stay inside one `BEGIN IMMEDIATE` transaction. `device_tests.rs` `authorize_capacity_fence_holds_under_interleaving` still exercises the fence. `app_state.rs` changes as recorded for source-trust selection. No SPIFFE peer-domain, service-binding or forwarding code changed.

2026-11-23 (#2680, merge of main 7ab65ea1 / #2898): `crates/gateway/src/app_state.rs` is the branch's reviewed bytes plus only main's two-argument `load_wasm_connectors` call. `Cargo.lock` is the union of both sides' edges (main's audit `hex`/`hkdf`/`hmac` and broker `sqlx` dev edges, the branch's storage `tempfile` dev edge; no new package or version), so the lock projection was recomputed for the merged graph.

2026-11-23 (RustSec fix, branch claude/rustsec-url-chrono): crates/connection-broker/Cargo.toml only drops `oauth2 = { workspace = true }` (the root workspace pin goes too); oauth2 was used solely for random PKCE verifier and OAuth state generation, now 32 OS-CSPRNG bytes base64url-encoded in flow::pkce. Removing it takes oauth2 5.0.0, chrono 0.4.45 (RUSTSEC-2026-0543, unmaintained), iana-time-zone 0.1.65, iana-time-zone-haiku 0.1.2, android_system_properties 0.1.6 and windows-core/-implement/-interface/-result/-strings out of Cargo.lock; url 2.5.8 -> 2.5.9 (RUSTSEC-2026-0592) and form_urlencoded 1.2.2 -> 1.2.3, reviewed as registry source diffs: url's blob: origin now takes the inner origin only for http, https and file (the stack-overflow fix), the path percent-encode set adds `^`, a backslash is no longer a host delimiter for non-special schemes, file-host drive-letter stripping and root double-dot handling follow the WHATWG URL Standard; form_urlencoded clamps an out-of-range start position instead of panicking; percent-encoding stays 2.3.2. The opensesame-gateway lock projection loses exactly those 12 packages and gains url 2.5.9 and form_urlencoded 1.2.3 (693 -> 683 nodes); every other change only retargets an existing edge to the new url or form_urlencoded. The gateway workspace projection changes only by removing workspace.dependencies.oauth2. No modeled source, transition, guard or persistence changed, so the model needs no change; the recorded hashes are recomputed for the reviewed bytes and the base revision is unchanged. Each previous hash was first confirmed to match the pre-change lock and manifests. Executed: cargo test -p opensesame-connection-broker --lib (572 passed), opensesame-gateway --lib (1257 passed, 10 ignored), opensesame-spiffe-source (104 passed, 3 ignored); cargo clippy --workspace --all-targets -D warnings and cargo fmt --check clean; osv-scanner reports no lockfile advisories. Lean suites not run here (no Lean toolchain).

2026-12-22 dependency review: async-nats 0.52.0 -> 0.53.0, read as a crates.io source diff: any TLS setting now requires TLS for every server, a discovered server is verified against a trusted name, servers are taken only from the INFO received inside TLS, and a WebSocket URL uses the client's own TLS handshake. The task bus already sets require_tls, tls_client_config and ignore_discovered_servers on every TLS profile, so these rules only add refusals. The configured rustls ClientConfig is still used as given for each handshake, so the one-shot verifier of an injected session is unchanged, and max_reconnects still counts server selections and resets on success. Also regex-automata 0.4.18 -> 0.4.19 and regex-syntax 0.8.11 -> 0.8.12 (canonicalization, panic and serialized quit-set fixes), and shuttle 0.9.9 -> 0.9.10 with shuttle-engine 0.1.7 -> 0.1.8 (frees finished stacks earlier and adds a scheduling point to contended semaphore releases). Other changes in the graph: jsonwebtoken 11.1.0 -> 12.0.0 (drops pem; reviewed in docs/security/evidence/2026-11-30-dependabot-2972-jsonwebtoken-12.md), aws-smithy-runtime-api 1.21.0 -> 1.22.0 (a default read timeout behind a newer behavior version), regex 1.13.2, clap 4.6.10, uniffi 0.33.0 (authenticator bindings, behind its ffi feature) and wasmtime 51.0.0 with its cranelift and wit crates (the Wasm connector sandbox). wasmtime, clap and uniffi were reviewed by use, not by reading their source: no source-trust, transport or SPIFFE path calls them. Manifests: crates/connection-broker/Cargo.toml moves only the aws-smithy-runtime-api pin; crates/authenticator-core/Cargo.toml moves uniffi to 0.33.0 and enables its macro-scaffolding feature, which 0.33 needs to export the three binding functions. The workspace projection changes only by the workspace versions of async-nats, jsonwebtoken and wasmtime; the previous value was reproduced from the last reviewed manifests first. No modeled source, transition, guard or persistence changed, so the model is unchanged and the base revision stays. Executed 2026-12-22 with Lean 4.24.0 and Rust 1.99.0: npm run verify:spiffe-peer-domain-formal passed. The scratch negative controls were not rerun.

2026-12-22 dependency review, second (#3037): Shuttle 0.9.10 -> 0.9.12 with shuttle-engine 0.1.10 and shuttle-std 0.1.7 (2 MiB default stacks, a waker of its own for a nested block_on, yield_now no longer wakes the running task, a scheduling point before an mpsc disconnect) changes the test scheduler only. tokio 1.54.1 -> 1.55.0 leaves watch, mutex, notify, timeout, abort and task state byte-identical; a semaphore closed during an acquire now gets its permits back, and an interval re-registers its timer differently on the same schedule. serde 1.0.230, serde_json 1.0.157, rand 0.10.5, blake3 1.8.9, constant_time_eq 0.6.2, toml_parser 1.1.7 and the tracing crates change formatting, parsing limits, sampling helpers or instruction selection that these properties do not rest on. rustls 0.23.46 -> 0.23.49, read in full: a client may now send more than one key share, a server prefers post-quantum and then P-384 groups, a group that was not offered is still refused with illegal_parameter, an exhausted write key now surfaces as an error, and certificate verification, client authentication, resumption checks and early-data limits are unchanged apart from an added handshake-alignment check. This repository uses the ring provider, which has no post-quantum group, and keeps early data disabled. hyper 1.12.0 -> 1.13.1 and http 1.5.0 -> 1.6.0 frame requests more strictly. aws-lc-rs 1.20.0 adds zeroization and RSA key checks. tonic 0.14.10 reports a stream cut mid-message as INTERNAL, which the source policy already classes as an outage and not as a withdrawal. rcgen 0.14.12 moves the default test key from P-256 to P-384, so the in-memory SPIFFE issuer now signs with P-384. hyper-util stays at 0.1.21: 0.1.22 answers 400 to an HTTP/2 preface split after byte 12, which crates/transport-security/tests/limits.rs now covers. instant-acme 0.8.5 -> 0.8.6 pins P-384 in finalize(), which the gateway does not call; aws-sigv4 1.6.5 -> 1.6.6 replaces the empty-payload hash with an equal constant; pkcs12, p12-keystore, x509-cert, cms, ecdsa and lru were read at their call sites. wasmtime 51.0.2 with cranelift, and the wast crates, were reviewed by use, not by reading their source: no modeled path calls them. Manifests move only the instant-acme and aws-sigv4 pins. crates/transport-security/src/lib.rs gains only an expect(deprecated) attribute on provider(), because rustls 0.23.48 deprecates the ring provider for lacking post-quantum key exchange; the provider is unchanged. Changed sources were read as crates.io diffs, partly by a separate review agent; blake3's assembly, aws-lc-sys and tokio's fs, process, signal and io-uring modules were not read. The workspace projection changes only by the hyper-util bound; the previous value was reproduced from the last reviewed manifests first. No modeled transition, guard or persistence changed, so the model is unchanged and the base revision stays. Executed 2026-12-22 with Lean 4.24.0 and Rust 1.99.0: npm run verify:spiffe-peer-domain-formal passed. The scratch negative controls were not rerun.

2026-12-22 dependency review, third (#3002): workload OIDC identities add an in-tree edge from the connection broker to opensesame-proof, which it calls to refuse weak issuer keys, and three optional dependencies (axum, opensesame-pki-core, x509-parser) behind the oidc-issuer-stand-in feature, which only the gateway's tests enable. All were already in the lock, so no version moved. crates/connection-broker/Cargo.toml and crates/gateway/Cargo.toml carry those lines; the workspace projection is unchanged, and no covered Rust source changed. No modeled transition, guard or persistence changed, so the model is unchanged and the base revision stays. Executed 2026-12-22 with Lean 4.24.0 and Rust 1.99.0: npm run verify:spiffe-peer-domain-formal passed. The scratch negative controls were not rerun.
