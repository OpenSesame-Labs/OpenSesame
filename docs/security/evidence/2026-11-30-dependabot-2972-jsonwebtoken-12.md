# Dependabot #2972 — jsonwebtoken 12.0.0 JWT verification

Date: 2026-11-30. Branch `dependabot/cargo/jsonwebtoken-12.0.0`, base `main`
`ec85031c1`. Workspace dependency `jsonwebtoken` moves from 11.1.0 to 12.0.0
with `default-features = false` and features `use_pem` and `aws_lc_rs`
unchanged. This note contains no secrets, tokens, or credential material.

The register entry is in
[formal authentication verification](../formal-auth-verification.md). Registry
suite `dpop` in `spec/formal/proof-registry.json` is unchanged: its
implementation paths, proof files and command still match
`spec/formal/proof-requirements.json`.

## Requirements

| ID | Implementation | Status after this bump |
|---|---|---|
| DPOP-R1, DPOP-R2 | `crates/proof/src/replay.rs`, `validator.rs`, `jwk.rs` | **Proved for the model.** Mapped bytes are unchanged, so `spec/formal/dpop/coverage.json` keeps its reviewed revision and hashes. JWT signature validation, claim typing, key binding, `htm`/`htu`/`ath`, clock monotonicity and multi-instance caches stay **unproved**. |
| Gateway issuer, audience and subject | `crates/gateway/src/host_authorization.rs`, `callout_evidence.rs`, `vault_relay/registration.rs` | Not a Lean suite. Re-reviewed against the 12.0.0 decoder and re-executed below. |
| Bitwarden HMAC access and purpose tokens | `crates/bitwarden-server/src/tokens.rs` | Not a Lean suite. Empty configured secret is a startup panic. The `bitwarden-account` exposure review records that source review. |

## What 12.0.0 changes for these decoders

From the 12.0.0 changelog (2026-11-13): empty HMAC keys are rejected by
`EncodingKey::from_secret` and `DecodingKey::from_secret`; unknown `crit`
header members are rejected; remaining `sub`, `iss` and `aud` type confusion
is fixed. In `Validation::validate`, a value that is present but not a string
(or a string array, for `iss` and `aud`) is `FailedToParse`. That fails closed
for `iss` and `sub` only when the corresponding check is enabled, and for
`aud` whenever `validate_aud` is still true. A claim the application struct
cannot deserialize still fails at `decode`.

`decode_dpop_proof` clears `required_spec_claims` and sets `validate_exp`,
`validate_nbf` and `validate_aud` to false, and it does not call `set_issuer`.
The new `iss`/`sub`/`aud` type check therefore does not run on a DPoP proof.
`DpopClaims` still requires string `jti`, `htm` and `htu` and an integer `iat`.
An unknown `crit` member fails inside `decode` before the replay window.
Minted proofs do not set `crit`. DPOP-R1 and DPOP-R2 do not depend on this
decoder behavior; they still rest on `proof_age_admits` and
`proof_replay_until`.

`HostAuthorizationVerifier::verify` and the vault-relay registration verifier
call `set_issuer` and `set_audience`, set leeway to 0, and turn off the
library `exp`/`nbf` checks so those instants are compared with the caller
clock. A non-string `iss` or `aud` fails closed in jsonwebtoken. `sub` is not
an enabled validation subject; the typed claim and the caller's principal
checks refuse a value that is not a usable string. Callout evidence requires
`iss`, `sub` and `exp`, sets the issuer, and sets the audience unless the
verifier was built without one (`validate_aud` is then false). A non-string
`iss` or `sub` fails closed, as does a non-string `aud` when an audience is
configured. None of these minters set `crit`; an inbound unknown `crit` member
is rejected.

`TokenKeys::new` documents the panic: a `Some` empty secret cannot build an
HMAC key, and only a missing secret is replaced with 32 process-local bytes.
`verify_access` sets the issuer. Purpose and registration tokens set the
issuer and audience. Access claims have no `aud` field; audience validation
stays at its default and accepts a token that omits `aud`.

## Fuzz workspace

`tests/fuzz/cargo` is an excluded workspace with its own direct
`jsonwebtoken` pin. This pull request moves that pin from 11.1.0 to 12.0.0,
with the same features as the root workspace (`default-features = false`,
`use_pem`, `aws_lc_rs`). `cargo update -p jsonwebtoken --precise 12.0.0` in
that directory refreshed `tests/fuzz/cargo/Cargo.lock` (jsonwebtoken 12.0.0,
dropping unused `pem` 3.0.6, and the `http-body-util` edge already required
by `opensesame-host-core`). `fuzz_jwt_jwk` parses a `Jwk` and passes it to
`assert_proof_key_strength` and `jwk_thumbprint`, so the direct pin and
`opensesame-proof` must be the same major version.

## Executed checks

Rust 1.99.0. Lean 4.24.0.

| Check | Result |
|---|---|
| `npm run verify:dpop-formal` | Passed. 9216 replay cases, 720 proof-window cases, 40 eight-thread races. Source hashes match reviewed revision `bb4feb90e9ff79dec74e09a9a66289e6d3539642`. The harness checks `proof_age_admits` and `proof_replay_until`, not JWT claim typing or `crit`. |
| `cargo test --locked -p opensesame-proof --lib -- jwk dpop` | 6 passed: `dpop_validation_success`, `dpop_missing_proof_rejected`, `dpop_wrong_key_rejected`, `dpop_replay_rejected`, `unrecognized_and_malformed_jwk_types_are_refused`, and the DPoP env parser. |
| `cargo test --locked -p opensesame-bitwarden-server --lib -- tokens::` | 3 passed: `access_tokens_carry_bitwarden_claims_and_only_verify_here`, `registration_and_access_tokens_are_not_interchangeable`, `refresh_tokens_are_random_and_stored_as_digests`. |
| `CC=gcc CXX=g++ cargo check --locked --manifest-path tests/fuzz/cargo/Cargo.toml --all-targets` | Exited 0. The excluded workspace, including `jwt_jwk`, type-checks against jsonwebtoken 12.0.0. `CC` and `CXX` select g++ because this environment's default clang driver does not see the libstdc++ headers. |
| `npm run audit:exposure` | CLEAN (21 surfaces, 717 reviewed sources). Fingerprints for `tokens.rs` were not recalculated. |

Registry suite `dpop` is unchanged. `coverage.json` was not rewritten.
Gateway issuer, audience and subject checks are still not a Lean suite.
