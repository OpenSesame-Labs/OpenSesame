# ADR 0229 — Hybrid post-quantum migration

- **Status:** Accepted
- **Date:** 2026-12-03
- **Builds on:** [ADR 0066](0066-certificate-manager-domain-model.md) N1,
  [ADR 0097](0097-bounded-kdf-policy.md),
  [ADR 0132](0132-optional-mtls-and-workload-identity.md),
  [ADR 0149](0149-nothing-stored-in-the-clear.md),
  [ADR 0187](0187-trusted-circle-quorum-sharing.md)
- **Implementation:** The cryptographic bill of materials and
  `npm run audit:crypto-cbom` are in this tree. Hybrid writers, dual-signed
  receipts, and the aws-lc-rs TLS provider are later work under this policy.
  They are not in this checkout.

## Context

Ciphertext sealed today under X25519 can be recorded and opened later if that
curve falls. The assets that cannot be rotated after the fact are xkeys seals,
native vault and share envelopes, and TLS sessions on the authority plane.
Audit receipts and release attestations are the other way around: they have to
keep verifying after a classical signature becomes forgeable. Short-lived JWT
and DPoP proofs are bounded by token lifetime. Their transport is the TLS
session.

OpenSesame is not a national security system. The procurement bar those
customers cite still names ML-KEM and ML-DSA, AES-256, and SHA-384 or SHA-512.
A hybrid shared secret stays confidential if either X25519 or ML-KEM holds.
A pure lattice seal does not, if the surprise is in the lattice family. The
product default is the hybrid.

[ADR 0149](0149-nothing-stored-in-the-clear.md) is unchanged. New key halves
are secret material.

## Decision

New key establishment uses hybrid **X25519MLKEM768** (TLS group `0x11EC` and
the application KEM). The classical half stays on the object so a v1 reader
and a peer that has not moved can still verify or open. Pure ML-KEM-1024 is
not a writer. `SecP384r1MLKEM1024` is not a second default.

Every ciphertext and envelope this tree can open today keeps opening, with
the same plaintext. That is v1 read forever. A later v2 writer does not
reinterpret v1 bytes. Readers accept v1 and v2 and fail closed on any other
version. Rewriting stored ciphertext is allowed later. It is not required to
ship a writer.

Native ML-KEM and ML-DSA use **aws-lc-rs**. One library covers the rustls
provider, the application KEM, and a later ML-DSA certificate authority
(ADR 0066 N1). A second production KEM implementation is not a dependency of
`xkeys`, `transport-security`, or `pki-core`. The build is the ordinary
aws-lc-rs build. A FIPS-validated module is a separate decision.

The symmetric layer and the password KDFs stay: AES-256-GCM, XChaCha20-Poly1305,
SHA-256, SHA-384, SHA-512, HKDF-SHA-256, HMAC-SHA-256, Argon2id, and
PBKDF2-HMAC-SHA-256. Argon2id parameter ceilings stay
[ADR 0097](0097-bounded-kdf-policy.md).

Audit receipts gain a second signature, ML-DSA-65, beside Ed25519. Those
two registry ids are components of the dual-signature policy
`ed25519+ml-dsa-65`. Neither is a legal writer id on its own. New receipts
emit both signatures. Ed25519 receipts that already exist keep verifying
with Ed25519 alone. New receipts that the policy marks dual-signed fail
closed if either half is missing.

Three paths stay outside the hybrid default:

- **Bitwarden and KeePass interop** keep the classical formats those files
  already use. An export written for Bitwarden is not an OpenSesame-only
  envelope.
- **WebAuthn and passkey PRF** protectors stay classical.
- **Sigstore** (or the current release attestation next to it) stays. A later
  post-quantum signature on release artifacts is added beside it, not instead
  of it.

Work lands in this order. A writer does not start until the rows it depends
on are in tree:

1. Inventory and this bill of materials. No algorithm change.
2. Registry ids in code, with reject-unknown. No behavior change.
3. TLS: `provider()` returns the aws-lc-rs rustls provider and prefers
   X25519MLKEM768. `transport-security` stays off the Wasm and browser graph.
4. xkeys seal v2. v1 open stays.
5. Share writers use the same hybrid. Decide the unused
   `noble-post-quantum-patched` override: remove it, or vet it.
6. Dual-signed audit receipts.
7. An ML-DSA certificate authority when the issuance stack can emit it.
8. New CLI and daemon identities stop being P-256-only. Old P-256 identities
   still verify.
9. A JOSE allowlist for JWT and DPoP. `none` and unknown `alg` values fail.
10. A post-quantum signature on release artifacts, beside the current
    attestation.

The canonical inventory is [`spec/crypto/cbom.json`](../../spec/crypto/cbom.json).
Its `algorithms` array names each registry id that has an in-tree caller, the
callers, and the Cargo and npm packages that implement it. `npm run audit:crypto-cbom`
(`scripts/security/crypto-cbom-gate.mjs`) checks unique ids, the status enum,
and that each id's primitive and status match the registry. `Cargo.lock` or
`package-lock.json` fails the gate when it adds a crypto package that is not
on a row or on a documented exception (Bitwarden interop, Sigstore, WebAuthn,
and primitives the registry does not name). The check runs in the changes
admission job, on commit, and on push. It does not replace
`npm run audit:exposure`.

## Consequences

- This record does not change a seal, a handshake, a receipt, or a quality
  floor. `tests/dependency_fence.rs` still keeps `transport-security` and
  aws-lc-rs off Wasm and browser builds.
- Reviewers can trace an in-tree primitive to a bill row. An id that is not
  in the registry is not a legal row.
- The gate does not prove that a caller uses only the algorithm named on its
  row. It proves the lockfile did not grow an unlisted crypto package and
  that the bill still matches the registry.
- Wasm and TypeScript do not link aws-lc-rs. A browser hybrid, if any, is the
  decision in row 5, not a second native stack.
