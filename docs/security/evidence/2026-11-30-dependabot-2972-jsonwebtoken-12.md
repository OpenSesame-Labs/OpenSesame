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

`tests/fuzz/cargo/Cargo.toml` still resolves jsonwebtoken 11.1.0 directly.
That excluded workspace is not a production dependency. Pull request 2967
bumps it, its lockfile, and the shared HMAC constructor to 12.0.0. This pull
request does not edit `tests/fuzz/cargo`, so the two bumps stay independently
reviewable. Until 2967 merges, `fuzz_jwt_jwk` does not compile against
`opensesame-proof` on this pin, because the path crate and the direct
jsonwebtoken pin would be different major versions.

## Executed checks

Rust 1.99.0. `cargo test --locked -p opensesame-proof -p opensesame-bitwarden-server -p opensesame-gateway` exited 0.

| Package | Result |
|---|---|
| `opensesame-proof` | 32 passed (27 library, 5 in `browser_es256`) |
| `opensesame-bitwarden-server` | 149 passed, 14 ignored (the ignored tests are the `bw_cli_oracle*` binaries) |
| `opensesame-gateway` | 1270 passed, 14 ignored (library tests, including host authorization, callout evidence and vault-relay registration) |
| `npm run audit:exposure` | CLEAN (21 surfaces, 717 reviewed sources) |

Lean `verify:dpop-formal` was not re-run. The mapped sources, the model and
the harness are unchanged, and that harness does not execute JWT validation.
A pass would not be evidence about claim typing or `crit`.
