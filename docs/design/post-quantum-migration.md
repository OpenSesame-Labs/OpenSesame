# Post-quantum migration

Design contract for OpenSesame's post-quantum migration. It records the hybrid
posture this tree will implement. It does not change code, formats on the
wire today, or quality gates.

- **Status:** Accepted design for the implementation stack. Not an ADR.
- **Date:** 2026-12-03
- **Drivers:** NSA cybersecurity advisory PP-26-4956 (2 December 2026),
  *Immediate Actions to Push Toward Post-Quantum*; CNSA 2.0 as summarized in
  that advisory's algorithm appendix (CNSSP 15).
- **Related:** [ADR 0066](../adr/0066-certificate-manager-domain-model.md) N1,
  [ADR 0132](../adr/0132-optional-mtls-and-workload-identity.md),
  [ADR 0149](../adr/0149-nothing-stored-in-the-clear.md),
  [ADR 0178](../adr/0178-authorization-checks-are-proofs-the-compiler-can-see.md),
  [ADR 0187](../adr/0187-trusted-circle-quorum-sharing.md),
  [key hierarchy](../security/key-hierarchy.md).

Three version spaces stay distinct. The Pages vault format
([vault format v1](../architecture/vault-format-v1.md)) is not the native
envelope version, and neither is the xkeys seal version. A change to one
does not bump the others.

Normative words: **MUST** and **MUST NOT** are requirements on the
implementation PRs in §8. **SHOULD** is a requirement those PRs may skip
only with a note in the PR that names the risk.

## 1. Scope and drivers

### What PP-26-4956 requires, and what this program does

PP-26-4956 tells owners and vendors of National Security Systems to accelerate
the move to CNSA 2.0. The dates in the advisory match the October 2026 FAQ:
CNSA 2.0 in new NSS acquisitions from 1 January 2027, equipment that cannot
support it phased out by 31 December 2030 unless excepted, and CNSA 2.0 in
use by 31 December 2031. The algorithm list is unchanged. For general use
that list is ML-KEM-1024 (FIPS 203), ML-DSA-87 (FIPS 204), AES-256, and
SHA-384 or SHA-512. Software and firmware signing also names LMS or XMSS
(SP 800-208). The advisory's six actions are inventory, TLS 1.3 with a
post-quantum or hybrid key exchange, PQC-capable certificate authorities,
re-issued certificates and re-signed firmware, updates that turn off legacy
defaults, and a tracked mitigation for anything that cannot yet move.

OpenSesame is not an NSS. The advisory is the procurement and interop bar a
customer in that market will cite, and it is the harvest-now-decrypt-later
warning for every long-lived ciphertext this product already stores. This
program takes the actions that reduce that exposure in this tree. It does
not claim a CNSA 2.0 parameter-set certification.

Where the advisory and the product default differ, the product default wins
until §10 is closed:

| Topic | CNSA 2.0 / PP-26-4956 | This program |
|---|---|---|
| Key establishment | ML-KEM-1024. Hybrids are not required. If a TLS hybrid is used, RFC 10024, and of its three groups only `SecP384r1MLKEM1024` pairs ML-KEM-1024 with P-384. | Hybrid **X25519MLKEM768** (RFC 10024 group `0x11EC`) for TLS and for application KEM. Pure ML-KEM-1024 is not a writer. |
| Signatures | ML-DSA-87. LMS or XMSS for software and firmware. | Audit receipts are dual-signed **Ed25519 + ML-DSA-65**. PKI follows ADR 0066 N1 (ML-DSA CA when the issuance stack can do it). Release signing is §10. |
| Symmetric | AES-256. SHA-384 or SHA-512. | Keep AES-256, XChaCha20-Poly1305, the SHA-2 family including SHA-256, Argon2id, and HKDF-SHA-256. |
| Module validation | CMVP for NSS deployments that need it. | No FIPS-validated aws-lc build in this program. |

The FAQ says NSA will not require hybrid products for security. This program
uses a hybrid anyway. Lattice parameter sets took further public cryptanalysis
through 2024–2026, and PP-26-4956 cites newly disclosed cryptanalytic findings
against cryptography in use without withdrawing ML-KEM or ML-DSA and without
naming a broken primitive. A hybrid shared secret is safe if **either**
X25519 or ML-KEM-768 holds. A pure ML-KEM-1024 seal is not, if the surprise
is in the lattice family rather than in the parameter size. X25519MLKEM768 is
also the only RFC 10024 group marked Recommended, and it is the group already
deployed by browsers and CDNs. `SecP384r1MLKEM1024` (`0x11ED`) stays in the
registry as `external` for an NSS profile (§10). It is not a second default.

### Threat model

The assets that cannot be rotated after a future cryptographically relevant
quantum computer, or after a lattice surprise, are the ones recorded today:

- **xkeys.** `crates/xkeys` seals bus and callout payloads to a recipient
  X25519 key. A recorded blob plus a later break of X25519 exposes the
  payload. The crate's hard rule stands: the seal key is client-held material,
  never the Host connection seal key or a broker wrapping key.
- **Vault and share envelopes.** Native item ciphertext
  (`crates/human-vault`, `crates/sealed-store`) and share envelopes
  ([ADR 0187](../adr/0187-trusted-circle-quorum-sharing.md)) sit under keys
  that outlive a TLS session. The symmetric layer is already 256-bit. The
  quantum-vulnerable step is any classical KEM or ECDH that wraps those keys,
  and any share that is itself a classical public-key seal.
- **TLS.** [ADR 0132](../adr/0132-optional-mtls-and-workload-identity.md)
  mTLS and workload identity protect authority-plane sessions.
  `crates/transport-security/src/lib.rs` builds every `ClientConfig` and
  `ServerConfig` with `provider()`, which today returns
  `rustls::crypto::ring::default_provider()`. ring has no ML-KEM. A passive
  recorder of those handshakes is the harvest-now case for session traffic.
  TLS hybrid does not replace envelope hybrid: a session key does not hide a
  blob that was sealed under X25519 at rest.
- **Receipts and release signatures.** These are trust-now-forge-later.
  Ed25519 audit receipts in `crates/audit` and classical release attestations
  must still verify after a quantum computer exists. Confidentiality hybrids
  do not fix that. Dual signatures do, for receipts, when §7 policy requires
  both halves. Release signing is a separate decision (§10).
- **Short-lived JWT and DPoP proofs.** Harvest value is bounded by token
  lifetime, and the token's transport is covered once TLS is hybrid. They
  stay in the registry so the allowlist work has an owner. They are not the
  first writer to flip.

[ADR 0149](../adr/0149-nothing-stored-in-the-clear.md) is unchanged. New key
halves are secret material. They are not logs, not `Debug` output, and not
new cleartext rows in client storage.

### Retained symmetric and KDF layer

New envelopes do not retarget the bulk cipher or the password KDF.

| Primitive | Where it sits today | Decision |
|---|---|---|
| AES-256-GCM | Pages vault body ([key hierarchy](../security/key-hierarchy.md)) | Keep. Explicit `aead_alg_id` on native v2 envelopes may also name it. |
| XChaCha20-Poly1305 | xkeys; native item and attachment ciphertext | Keep. Default AEAD for xkeys v2 and for native envelopes. |
| SHA-256, SHA-384, SHA-512 | SHA-256 is the KDF and commitment hash | Keep the family. New protocol info strings still use HKDF-SHA-256. |
| HKDF-SHA-256 | xkeys, attachment keys, receipt commitments | Keep. |
| HMAC-SHA-256 | Receipt keyed commitments (`crates/audit`) | Keep. |
| Argon2id | Native envelope password → KEK | Keep. |
| PBKDF2-HMAC-SHA-256 | Pages vault password protector, PIN KEK | Keep. |

A deployment that must present a CNSA symmetric profile can select
`aes-256-gcm` through the v2 algorithm id. That selection is not the default
and is not implied by this document (§10).

### Library

Production ML-KEM and ML-DSA on native targets **MUST** use **aws-lc-rs**.

`provider()` has to move to the rustls aws-lc-rs `CryptoProvider` for
X25519MLKEM768 to exist in the handshake. A second KEM in the application
(libcrux, or the RustCrypto `ml-kem` crate) would mean two implementations of
FIPS 203 on the confidentiality path, two KAT surfaces, and a drift risk
between the TLS group and the seal. aws-lc-rs is also the library ADR 0066 N1
already names, beside RustCrypto, as the acceptable place for ML-DSA X.509
once that stack is real. One native library covers the TLS provider, the
application KEM, and the later CA.

libcrux is a strong pure-Rust ML-KEM with a verification story. It is a
legitimate **test-only** oracle for known-answer comparison. It **MUST NOT**
be a production dependency of `xkeys`, `transport-security`, or `pki-core`.
RustCrypto `ml-kem` matches the style of the current xkeys stack
(`x25519-dalek`, `hkdf`, `sha2`, `chacha20poly1305`) and still would not
supply the rustls provider, so TLS would link aws-lc-rs regardless. Splitting
the two is rejected.

The aws-lc-rs build in this program is the ordinary build. The FIPS feature
(AWS-LC-FIPS / CMVP) is a future option for a deployment that needs a
validated module. It is out of scope here (§2). Enabling it is not a drive-by
flag in the TLS PR.

Wasm and TypeScript do not link aws-lc-rs. The browser graph stays free of
`transport-security` (the crate docs and `tests/dependency_fence.rs` already
require that). The Wasm/TS hybrid, if any, is the PR 5 vet-or-remove decision
for the unused `noble-post-quantum-patched` override (§8).

## 2. Non-goals

- **FIPS CMVP build.** No aws-lc FIPS flavor, no CMVP certificate, no claim
  that the default build is a validated module. Revisit when an NSS deployment
  requires it.
- **WebAuthn / FIDO post-quantum.** Passkey and PRF protectors in the
  [key hierarchy](../security/key-hierarchy.md) stay classical. This program
  does not wait on a PQ authenticator, and it does not invent one.
- **Bitwarden interop.** Import and export keep the classical formats those
  files already use. A Bitwarden export **MUST** remain readable without an
  ML-KEM key, and an export written for Bitwarden **MUST NOT** be a v2-only
  OpenSesame envelope. That path is the exception to "new writes use v2".
  OpenSesame's own vault, xkeys, and share bytes are not the exception.
- **Sigstore-only release attestation.** PR 10 adds an OpenSesame
  post-quantum signature on release artifacts. Existing Sigstore (or other
  current) attestation stays. This program does not treat "Sigstore has not
  flipped algorithms yet" as a reason to skip our own signature, and it does
  not delete the existing attestation because a PQ signature exists.
- **Pure ML-KEM-1024 seals, ML-DSA-87 as the only receipt signature, and a
  custom TLS combiner.** Those are either external registry rows or rejected
  designs. They are not silent options for an implementer.
- **Bulk rewrite of stored ciphertext as a merge gate.** Readers accept v1
  for as long as the product does. Rewriting old blobs is allowed later. It
  is not required to ship any PR in §8.

## 3. Algorithm registry

This table is the registry. PR 2 lifts these id strings into code. An id not
in this table is not a legal `aead_alg_id`, `kem_alg_id`, JOSE allowlist
entry, or feature-gate name. Status values:

- **keep** — new writes and reads stay as they are.
- **hybrid** — new writes use this id together with its pair. The classical
  half remains verifiable on old objects.
- **replace** — new writes stop using this as the **sole** algorithm.
  Verifiers and openers stay. Read-forever includes these rows.
- **external** — not an OpenSesame default. Named so a CBOM, an import, or a
  later profile can refer to it. No PR in §8 implements it unless that PR
  says so.

| id | primitive | use case | CNSA 2.0 mapping | classical / PQ pair | status |
|---|---|---|---|---|---|
| `x25519` | ECDH | xkeys v1 seal; classical half of the hybrid | Not in the suite. CNSA 1.0 curve is P-384. | Classical half of `x25519mlkem768` | replace |
| `ml-kem-768` | ML-KEM (FIPS 203) | Component of the hybrid only. Never a standalone seal. | Suite parameter is ML-KEM-1024. | PQ half of `x25519mlkem768` | hybrid |
| `x25519mlkem768` | Hybrid KEM | TLS 1.3 group `0x11EC` (4588, RFC 10024); xkeys seal v2; share seals | Hybrid. PQ half is below the NSS parameter set. IANA Recommended = Y. | X25519 + ML-KEM-768 | hybrid |
| `ml-kem-1024` | ML-KEM (FIPS 203) | NSS key establishment, if a later profile needs it | Key establishment, all levels | None in the default profile | external |
| `secp256r1mlkem768` | Hybrid KEM | RFC 10024 group `0x11EB`. Not selected. | Hybrid with a NIST curve and ML-KEM-768. IANA Recommended = N. | P-256 + ML-KEM-768 | external |
| `secp384r1mlkem1024` | Hybrid KEM | RFC 10024 group `0x11ED`. The group whose sizes match CNSA if a hybrid is configured. | P-384 + ML-KEM-1024. IANA Recommended = N. | P-384 + ML-KEM-1024 | external |
| `xchacha20-poly1305` | AEAD | xkeys; `human-vault`; `sealed-store` | Not in the suite | None | keep |
| `aes-256-gcm` | AEAD | Pages vault body; optional native v2 `aead_alg_id` | AES-256 is the suite's symmetric cipher | None | keep |
| `sha-256` | Hash | HKDF, receipt commitments, v1 domain separation | Suite hashes are SHA-384 and SHA-512 | None | keep |
| `sha-384` | Hash | Available. Not the current protocol KDF. | Approved hash | None | keep |
| `sha-512` | Hash | Available. Not the current protocol KDF. | Approved hash | None | keep |
| `hkdf-sha-256` | KDF | xkeys; attachment keys; receipt commitments | Built on SHA-256 | None | keep |
| `hmac-sha-256` | MAC | Receipt idempotency and intent commitments | Not a suite MAC | None | keep |
| `argon2id` | Password KDF | Native envelope KEK | Outside the suite | None | keep |
| `pbkdf2-hmac-sha-256` | Password KDF | Pages vault password protector; PIN KEK | Outside the suite | None | keep |
| `ed25519` | Signature | `crates/audit` receipt signature; classical half of the dual signature | Not in the suite | Classical half of `ed25519+ml-dsa-65` | hybrid |
| `ml-dsa-65` | ML-DSA (FIPS 204) | Second receipt signature; first PQ CA parameter size | Suite parameter is ML-DSA-87 | PQ half of `ed25519+ml-dsa-65` | hybrid |
| `ml-dsa-87` | ML-DSA (FIPS 204) | NSS general-purpose signature, if a later profile needs it | Signatures, all levels, including software and firmware | None in the default profile | external |
| `ecdsa-p256` | ECDSA | CLI and daemon identity keys; JWT / DPoP `ES256` | Not in the suite. CNSA 1.0 is P-384. | None | replace |
| `ecdsa-p384` | ECDSA | CNSA 1.0 interim. Not a current default. | CNSA 1.0 signature and ECDH curve | None | external |
| `rsa-3072-min` | RSA | Bitwarden and other import material. Not a writer. | CNSA 1.0 minimum modulus | None | external |
| `lms` | Stateful hash signature | Release-signing candidate (SP 800-208) | Software and firmware signing | Chosen against `ml-dsa-87` in §10, not before | external |
| `xmss` | Stateful hash signature | Same candidate family as `lms` | Software and firmware signing | Same open choice as `lms` | external |
| `webauthn-prf` | PRF → HKDF KEK | Vault protector | Outside this program (§2) | None | keep |
| `sigstore` | Release attestation | Current external release attestation | Not a CNSA primitive. Kept beside PR 10. | None | external |

`ed25519+ml-dsa-65` is the dual-signature policy name (both rows above). It
is not a JOSE `alg` and not a TLS signature scheme. The same text may appear
in a receipt as descriptive `sig_alg`. That field is not the verifier's
requirement (§7).

Pre-standard Kyber groups (`X25519Kyber768Draft00`, `0x6399`, and the P-256
draft group `0x639A`) **MUST NOT** be offered. RFC 10024 obsoletes them.

## 4. Envelope and seal versions

Read-forever: every ciphertext and envelope this tree can open today **MUST**
open after this program, with the same plaintext. New writes use v2 once the
PR that owns that format has landed and its proof gate is green. A v1 object
is not invalid, expired, or "legacy" in the sense of a reader that refuses
it.

Writers **MUST NOT** emit a version they do not implement. Readers **MUST**
accept every version this document defines (v1 and v2) and **MUST** fail
closed on any other version byte or version field. That is the "reject
unknown on write, not on read" rule: unknown means "not v1 and not v2". v1
on read is required. v1 on write, after the v2 writer is on, is forbidden
except where a peer has no hybrid key and has not advertised
`hybrid_required` (§7).

### 4.1 Native envelopes (`human-vault`, `sealed-store`)

v1 semantics stay. The 256-bit vault root key, the item data key, attachment
HKDF-SHA-256, Argon2id, XChaCha20-Poly1305, and the associated data described
in the [key hierarchy](../security/key-hierarchy.md) do not change for a v1
envelope. A v1 reader that has not been upgraded **MUST** still open a v1
envelope, which means v2 is a new version value, not a reinterpretation of
v1 bytes.

v2 is additive:

- `aead_alg_id` (required on v2): `xchacha20-poly1305` or `aes-256-gcm`.
  The default writer uses `xchacha20-poly1305`.
- `kem_alg_id` (optional): present only when that field is wrapped by a KEM.
  The only value this program writes is `x25519mlkem768`. Absent means the
  field is wrapped by the symmetric KEK path, as v1 fields are.

A v2 reader **MUST** reject a v2 envelope whose `aead_alg_id` or
`kem_alg_id` is not in §3. It **MUST NOT** guess. Associated data for v2
**MUST** cover the version, both algorithm ids (a distinguished empty
encoding when `kem_alg_id` is absent), and the v1 associated-data fields, so
an algorithm-id swap fails the AEAD tag.

Pages vault format v1 (AES-256-GCM under the vault key) is unchanged. It does
not gain `kem_alg_id` in this program. Its body cipher is already AES-256-GCM.

### 4.2 xkeys SEAL v1 (read path)

Today, `crates/xkeys/src/lib.rs`:

- `SEAL_VERSION` is `1`.
- HKDF info is `opensesame-xkeys-v1`.
- Layout is `version (1) || ephemeral X25519 public (32) || nonce (24) || ciphertext || tag`.
- AEAD is XChaCha20-Poly1305. Salt for HKDF-SHA-256 is
  `ephemeral_pk || recipient_pk`. IKM is the X25519 shared secret. Associated
  data is `info || ephemeral_pk || recipient_pk`.

`open` **MUST** keep accepting this layout, this info string, and these
lengths. The v1 info string **MUST NOT** be used to derive a v2 key. v1 test
fixtures are frozen bytes (§9), not vectors regenerated from the v2 code
path.

### 4.3 xkeys SEAL v2 (write path)

Wire layout, big-endian, no extra framing:

| Offset | Length | Field |
|---:|---:|---|
| 0 | 1 | Version byte `2` |
| 1 | 32 | Ephemeral X25519 public key |
| 33 | 1088 | ML-KEM-768 ciphertext (FIPS 203 encapsulation to the recipient encapsulation key) |
| 1121 | 24 | XChaCha20-Poly1305 nonce |
| 1145 | plaintext length + 16 | Ciphertext and tag |

Minimum accepted length on open is 1161 bytes. Shorter input is truncated.
The ML-KEM-768 encapsulation key is 1184 bytes and the decapsulation key is
2400 bytes. Those are identity-key sizes, not wire sizes. The sender's
ephemeral ML-KEM encapsulation key is not sent; only the ciphertext is.

Recipient public bundle, in the identity document rather than on each seal:

| Field | Length | Id |
|---|---:|---|
| X25519 public | 32 | `x25519` |
| ML-KEM-768 encapsulation key | 1184 | `ml-kem-768` |
| Bundle algorithm | — | `x25519mlkem768` |

Secret halves are zeroized on drop, the same rule as `XKeyPair` today. `Debug`
**MUST NOT** print them.

Key schedule for v2, given both shared secrets and the transcript in §5:

1. `ss_hybrid` = hybrid combiner, 32 bytes, context label `xkeys`.
2. HKDF-SHA-256 with salt = `ephemeral X25519 public || recipient X25519 public`
   (64 bytes), IKM = `ss_hybrid`, info = `opensesame-xkeys-v2`, length 32.
   That 32-byte output is the XChaCha20-Poly1305 key.
3. Associated data = `opensesame-xkeys-v2 || ephemeral X25519 public || recipient X25519 public || mlkem ciphertext`.

Step 2 is the v1 `derive_aead_key` shape with a new IKM and a new info
string. The info string `opensesame-xkeys-v1` is legal only inside the v1
open path.

X25519 contributory check (reject the all-zero shared secret) is **v2
only**, before the combiner. v1 open **MUST** stay byte-compatible with
today's function, including its error variants for existing tampered
fixtures. ML-KEM implicit rejection stays inside the KEM. A wrong
decapsulation still produces some shared secret; the AEAD tag rejects it.
Open **MUST** surface that as the existing AEAD failure, not as a distinct
"KEM failed" error that an attacker can use as an oracle.

`seal` writes version `2` when the caller has a recipient bundle for
`x25519mlkem768`. It writes version `1` only when the recipient has no
hybrid bundle and has not set `hybrid_required`. After PR 4, a caller that
passes an explicit version other than the version `seal` selected **MUST**
be rejected. There is no API for "write version 7".

### 4.4 Sharing

[ADR 0187](../adr/0187-trusted-circle-quorum-sharing.md) shares and any other
application KEM that is not the TLS handshake **MUST** use the §5 combiner.
They **MUST NOT** grow a second combiner.

- A share that is already an xkeys blob uses §4.3 with context label `xkeys`.
- A share that is a native envelope field uses §4.1 with
  `kem_alg_id = x25519mlkem768`, context label `share`, and HKDF info
  `opensesame-share-v2`. The IKM of that HKDF is `ss_hybrid`. The salt is
  the same 64-byte X25519 public concatenation as §4.3.

v1 shares **MUST** open without an ML-KEM key. Recombining a v1 quorum share
does not require a hybrid recipient. New shares write v2 once the recipient
bundle exists, subject to §7.

## 5. Hybrid combiner

This combiner is for application seals (xkeys and sharing). It is not the TLS
combiner.

### 5.1 TLS

TLS 1.3 key establishment **MUST** use the named group X25519MLKEM768, code
point `0x11EC` (4588), as specified by RFC 10024. RFC 10024 builds on the
hybrid key-agreement framework in RFC 9954. The rustls aws-lc-rs provider
implements that group. `provider()` in
`crates/transport-security/src/lib.rs` is the only construction site; the
process-wide rustls default stays unused.

OpenSesame **MUST NOT** run a second combiner on the TLS key schedule, **MUST
NOT** implement HPKE (RFC 9180) inside the handshake, and **MUST NOT** feed
`ss_hybrid` into rustls. RFC 9180 remains the reference for the *shape* of
application public-key encryption (KEM, then KDF, then AEAD). The KEM id, the
info strings, and the transcript below are ours. They are not DHKEM(X25519,
HKDF-SHA256) from RFC 9180, and they are not a reason to touch the TLS
exporter.

Ordered groups and the `hybrid_required` bit are §7. The obsolete draft
code point `0x6399` is not offered.

### 5.2 Application combiner

Name: `opensesame-hybrid-v1`. Domain-separation label for the extract/expand
info is the ASCII string `opensesame-hybrid-v1`. That label is not an HKDF
info string used by xkeys v1 or v2. xkeys v2's info string is applied only
in the second HKDF (§4.3).

Inputs:

| Input | Rule |
|---|---|
| `ss_x` | X25519 shared secret. Exactly 32 bytes. All-zero is rejected before this function on the v2 path. |
| `ss_m` | ML-KEM-768 shared secret. Exactly 32 bytes. |
| `transcript` | Protocol byte string. Both parties recompute it without either shared secret. |
| `context` | Zero or more UTF-8 labels. xkeys uses the single label `xkeys`. Sharing envelopes that are not xkeys blobs use the single label `share`. |

`u16be(n)` is a 2-byte unsigned big-endian length. `lp(b) = u16be(len(b)) || b`.
A length that does not fit in 16 bits is a construction error.

```text
context_bytes = lp(label_1) || lp(label_2) || ...   # empty if no labels

ikm  = lp(ss_x) || lp(ss_m)
salt = lp(transcript) || lp(context_bytes)

prk = HKDF-SHA-256-Extract(salt, ikm)
ss_hybrid = HKDF-SHA-256-Expand(prk, info = "opensesame-hybrid-v1", L = 32)
```

Output length is 32 bytes. Both shared secrets are length-prefixed, so a
32-byte string cannot be moved from one input to the other without changing
the IKM. The transcript is in the salt, so a swapped ciphertext or a swapped
recipient key changes `ss_hybrid` even if a broken caller reused shared
secrets.

xkeys transcript, fixed field order, raw concatenation of the fixed-size
fields after one length-prefixed domain:

```text
domain = lp(utf8("opensesame-xkeys-seal-v2"))
transcript = domain
          || eph_x25519_pk          # 32
          || mlkem768_ct            # 1088
          || recip_x25519_pk        # 32
          || recip_mlkem768_ek      # 1184
```

Share-envelope transcript is the same shape with domain
`lp(utf8("opensesame-share-seal-v2"))` and context label `share`.

The TLS hybrid concatenation (ML-KEM shared secret and ECDH shared secret in
the RFC 10024 / RFC 9954 order, with no length prefixes and no these
domains) **MUST NOT** equal `ss_hybrid` for any vector in the KAT set. The
two constructions are not interchangeable. A test that asserts they differ
is part of the PR 4 gate.

### 5.3 Known-answer tests

PR 4 checks in vectors. This document does not embed expected digests, so a
hand edit cannot silently redefine the combiner.

- **NIST.** FIPS 203 ML-KEM-768 encapsulation and decapsulation KATs (ACVP
  or the NIST KAT file). RFC 7748 X25519 vectors for the classical half.
  These pin aws-lc-rs. They do not pin `ss_hybrid`.
- **Cross-test.** At least two independent computations of `ss_hybrid` and of
  the §4.3 AEAD key from published inputs: the production aws-lc-rs path, and
  a second implementation used only under test (libcrux as a dev-dependency,
  or a reviewed script that is not linked into the binary). The expected
  bytes live in-tree next to the test. A mismatch fails CI.
- **Negative.** Swapped `ss_x` / `ss_m`, truncated transcript, v1 info string
  used with v2 inputs, and the raw TLS concatenation each fail to reproduce
  the v2 AEAD key. Tampered ML-KEM ciphertext fails open with the AEAD error.

Wasm or TypeScript code that seals **MUST** consume the same vectors before
it is allowed to ship (§8, PR 5).

## 6. Key IDs and agility

### Receipt key ids

`crates/audit` today derives `receipt-key:<hex of the 32-byte Ed25519 public
key>` in `receipt_key_id`. That string **MUST** stay stable for every
existing Ed25519 verifying key. Verifiers that key their trust store on it
keep working.

ML-DSA-65 public keys are not 32 bytes. They **MUST NOT** be dropped raw into
the same hex slot. The PQ id is:

```text
receipt-key:mldsa65:<hex SHA-256 of the ML-DSA-65 public key>
```

A dual-signed receipt records both ids. Whether ML-DSA is mandatory is a
property of the verify set, not of `sig_alg` (§7). An entry is unpaired
(`receipt-key:<hex>` only) or paired (that id plus
`receipt-key:mldsa65:<hex>`). Unpaired entries are the v1 path: Ed25519
only, including every stored receipt that has no PQ field. Paired entries
require both signatures. One Ed25519 public key belongs to one entry. The
`pqc-receipts` writer **MUST** sign with the Ed25519 key of a paired entry
and **MUST NOT** reuse an unpaired historical key as that classical half.
The historical key stays in the verify set so its receipts keep verifying.
Retirement stays "the public half is in the verify set", which is already
how `OPENSESAME_RECEIPT_VERIFY_KEYS` works for Ed25519. The Ed25519 seed
environment variable `OPENSESAME_RECEIPT_SIGNING_KEY` stays the Ed25519
seed. PR 6 adds a second provisioned secret for the ML-DSA-65 signing key.
It **MUST NOT** overload the Ed25519 variable with a new encoding. Local
development may use an ephemeral ML-DSA key the same way it uses an
ephemeral Ed25519 key. A `hybrid_required` authority host **MUST** refuse
to start without both secrets, once that profile is on. A host whose
receipt writer is `pqc-receipts` **MUST** refuse to start without the
ML-DSA-65 signing secret as well as the Ed25519 seed. A host in neither
profile keeps today's rule: production or networked start requires the
Ed25519 seed.

Commitments (HKDF-SHA-256 then HMAC-SHA-256, per family salt and purpose)
stay rooted at the Ed25519 seed. They are not re-rooted at the ML-DSA key.
Domain separation inside `crates/audit` is unchanged.

### Negotiation flags

Flags are properties of a peer or of a policy object, not of a global
mutable default that a caller can clear.

| Flag | Values | Effect |
|---|---|---|
| Recipient bundle | absent, or `x25519mlkem768` | Absent: sender may write xkeys v1. Present: sender writes v2. |
| `hybrid_required` | false, true | True: sender **MUST** write v2 and **MUST** negotiate X25519MLKEM768. No classical fallback. |
| Receipt `sig_alg` | `ed25519`, `ed25519+ml-dsa-65` | Descriptive label inside the signed body. Secondary. Not the ML-DSA gate. See §7. |
| Receipt verify policy | unpaired `receipt-key:`; paired `receipt-key:` + `receipt-key:mldsa65:`; era `receipt_format_version >= 2`; issuer profile `pqc-receipts` | Configured trust and era. This decides when ML-DSA is mandatory. See §7. |
| JOSE allowlist | list of §3 ids that are also registered JOSE `alg` values | §7. |
| TLS groups | ordered list | §7. Default order is `x25519mlkem768`, then `x25519` only if the listener policy allows classical KEX. |

### Feature gates

Each implementation PR lands its **reader** unconditionally (v1 and, once
that PR defines it, v2) and gates the **writer** so a half-built writer
cannot emit v2 from a release binary. The gate is a crate feature, default
off in the PR that introduces the writer, default on in the same PR once the
proof gate in §8 is part of CI. A later PR **MUST NOT** turn a writer on by
skipping the gate.

| Feature | PR | Writer it gates |
|---|---|---|
| `pqc-tls` | 3 | Offering and preferring `0x11EC` |
| `pqc-xkeys-v2` | 4 | `seal` version byte `2` |
| `pqc-share` | 5 | Share envelopes with `kem_alg_id` |
| `pqc-receipts` | 6 | Dual signature on new receipts; both fields always; empty PQ signature is invalid output |
| `pqc-pki` | 7 | Issuing ML-DSA certificates |
| `pqc-cli` | 8 | New CLI / daemon identity keys that are not P-256-only |
| `pqc-jose` | 9 | JOSE allowlist object; no new `alg` values until IANA has them |
| `pqc-release` | 10 | PQ signature on release artifacts |

PR 2 (the registry) has no feature gate. Id strings are always present.
Unknown ids are rejected in every build.

## 7. Downgrade protection

### TLS

The migrated client and server in `transport-security` **MUST** use TLS 1.3
only. X25519MLKEM768 is not a TLS 1.2 group. A configuration that still
enables TLS 1.2 on an authority-plane listener is not the PQ profile.

Group preference, highest first:

1. `x25519mlkem768` (`0x11EC`)
2. `x25519`, only when the listener or the client policy has classical KEX
   enabled

`hybrid_required` peers omit (2) and **MUST** abort the handshake if the
negotiated group is anything else. A peer that does not advertise
`hybrid_required` may still negotiate (1) when both sides offer it. Silent
fallback from (1) to (2) is allowed only for that non-required peer, and the
negotiated group **MUST** be visible to the existing provenance and guard
path (ADR 0132). It **MUST NOT** be logged as a success while a policy
object said required.

Draft Kyber groups are not in the list. `secp384r1mlkem1024` is not in the
default list (§10).

### Seals

- Writers emit v2 when the recipient bundle exists.
- Writers emit v1 only for a recipient with no hybrid bundle and without
  `hybrid_required`.
- Writers **MUST** reject an explicit version other than the one those two
  rules select. That is the write-side rejection of unknown versions.
- Readers accept v1 and v2 and reject every other version. Refusing v1 on
  read is a break of this design.
- `hybrid_required` with no bundle is a failed configuration, not a cue to
  fall back. The sender returns an error and writes nothing.
- Capability advertisement is the recipient bundle plus the optional
  `hybrid_required` bit. There is no third "I support PQ" hint. A hint that
  is not backed by a bundle **MUST** be ignored.

### Receipts

`sig_alg` is descriptive and secondary. It is not the gate that requires
ML-DSA-65. New receipts set it to `ed25519+ml-dsa-65`. A stored v1 receipt
leaves it absent or sets it to `ed25519`. When both signatures are present,
each signature covers `sig_alg`. Coverage under Ed25519 does not stop a
forger who can produce Ed25519 signatures: they rewrite `sig_alg` to
`ed25519`, strip the PQ half, and re-sign. A verifier that requires
ML-DSA-65 only when `sig_alg` is `ed25519+ml-dsa-65` then accepts the
receipt on the v1 path. Verifiers **MUST NOT** treat `sig_alg` as that
requirement.

Configured verifier policy decides when ML-DSA-65 is mandatory. Policy is
trust and era. It is not receipt body text alone. The PQ field is
`pq_signature`. PR 6 uses that name. Policy **MUST** require a present and
valid `pq_signature` when any of the following holds:

- The verify set has a paired entry for the receipt's Ed25519 id:
  `receipt-key:<hex>` together with `receipt-key:mldsa65:<hex>` (§6).
- The configured era for that receipt requires
  `receipt_format_version >= 2`. This is the receipt format era. It is a
  different version from `receipt_schema_version`. Schema 6 (opaque
  result and intent commitment) is unchanged. A body that reports a lower
  `receipt_format_version`, or omits it, does not leave that era.
- The issuer profile is `pqc-receipts`. Verification for that issuer
  **MUST** refuse unless `pq_signature` is present and valid.

The Ed25519 signature stays in the existing `signature` field. A verifier
**MUST** require it on every receipt it accepts. A verifier **MUST NOT**
accept a PQ-only receipt. New receipts need both halves so a break of one
algorithm does not make the receipt forgeable.

**Writers.** The `pqc-receipts` gate controls emission. While it is on,
every new receipt **MUST** include both signature fields and **MUST** set
`receipt_format_version` to 2 or greater. An empty or absent
`pq_signature` is invalid output and **MUST NOT** be emitted. The gate
does not have an Ed25519-only writer. The gate does not remove the v1
verify path: readers still accept historical receipts (§6).

**v1 historical receipts.** Unchanged, forever. They have no PQ field and
no `receipt_format_version` of 2 or greater. Verifiers **MUST** verify
them with Ed25519 only. That path is an unpaired
`receipt-key:` entry whose era does not require
`receipt_format_version >= 2` and whose issuer is not `pqc-receipts`.
Stored receipts under that entry stay valid. One Ed25519 public key is one
verify-set entry (§6). The `pqc-receipts` writer **MUST** use a paired
entry. It **MUST NOT** use an unpaired historical key as the classical
half of a new receipt.

**Downgrade.** A verifier **MUST NOT** accept a post-cutover receipt that
has an Ed25519 signature and is missing a valid `pq_signature` when the
verify policy for that receipt's era requires dual material. This holds
when `sig_alg` says `ed25519` and when `sig_alg` is absent. Removing
`pq_signature` without re-signing fails the Ed25519 check. Re-signing
Ed25519 after the removal, or after rewriting `sig_alg` or
`receipt_format_version`, still fails when policy requires dual material.

`assert_schema_invariants` gains the dual-signature rule for receipts the
policy marks dual-required. It does not grow a bypass flag. It does not
take the requirement from `sig_alg`. Field names inside
`InvocationReceipt` other than `pq_signature` are fixed in PR 6 when the
domain type changes.

### JOSE and DPoP

PR 9 introduces a policy object that lists the JOSE `alg` values a caller
may accept. The object is the allowlist. Code **MUST** reject `none`, empty,
and any `alg` not on the list. The check is one typed policy at the boundary
that verifies the token ([ADR 0178](../adr/0178-authorization-checks-are-proofs-the-compiler-can-see.md)),
not a copy of the same string compare at each call site.

Until an ML-DSA `alg` is registered with IANA, the allowlist for DPoP and
session JWTs contains the classical values the product already verifies
(`ES256` for P-256, `EdDSA` for Ed25519, and no others unless a caller
already has a reviewed dependency on them). This program **MUST NOT** mint a
private `alg` string. Short-lived tokens stay classical at the signature.
Their transport is the TLS hybrid. When IANA registers an `alg` this
registry can name, adding it is an allowlist change that also adds the id
to §3. It is not an emergency parser change.

CLI and daemon P-256 keys follow the same read-forever rule. Existing P-256
identities verify. New identities after PR 8 are not P-256-only: they carry
a PQ or hybrid signature key from this registry (`ml-dsa-65`, dual-signed
the way receipts are) while the P-256 key remains for peers that have not
moved. PR 8 states which of those two shapes the CLI tool actually writes.
It does not introduce `ecdsa-p384` as a quiet substitute.

## 8. 10-PR rollout map

Order is the dependency order. PR *n* does not start its writer until the
PRs it lists have merged. Readers can land with the PR that defines them.
Proof gates are CI, not review comments. No PR loosens a quality baseline
(§9).

| PR | Delivers | Depends on | Proof gate |
|---|---|---|---|
| 1. Inventory and CBOM | Cryptographic bill of materials keyed by §3 ids, naming the current caller for each row that exists in tree today. No algorithm change. | — | Review can trace every in-tree primitive in §1 and §3 to a CBOM row. Ids match this document. |
| 2. Registry | Id strings, status, and reject-unknown in one module. No behavior change for seals, TLS, or receipts. | 1 | A test rejects an id that is not in §3. The module's table matches this document. |
| 3. TLS | `provider()` returns the aws-lc-rs rustls provider. Group `0x11EC` preferred. TLS 1.3 only on that profile. ring is no longer the provider this crate constructs. | 2 | Handshake test negotiates X25519MLKEM768. A hybrid-required peer fails against a classical-only server. A TLS 1.2 offer fails. `0x6399` is absent. Dependency fence still excludes this crate from Wasm. |
| 4. xkeys v2 | §4.3 writer, §5 combiner, v1 open kept. | 2 | FIPS 203 and RFC 7748 KATs. Cross-test vectors for `ss_hybrid` and the v2 AEAD key. Frozen v1 fixtures open to the original plaintext. New seals start with byte `2`. Version `0` and `3` fail open. TLS-style concatenation does not equal `ss_hybrid`. |
| 5. Sharing and Wasm/TS | ADR 0187 and other share writers use §4.4. Decision on `noble-post-quantum-patched`. | 4 | Frozen v1 share fixtures open. New shares are v2. One combiner: a share test calls the same function as xkeys, with label `share` where §4.4 says so. Noble policy below is resolved in the PR, not deferred. |
| 6. Receipts | Dual signature §7. Second key id. Ed25519 id stable. ML-DSA required by verify policy, not by `sig_alg`. | 2 | v1 receipts verify with Ed25519 only and have no PQ field. New `pqc-receipts` receipts fail if either signature is removed or if `pq_signature` is empty. Re-signing Ed25519 after setting `sig_alg` to `ed25519` and dropping `pq_signature` still fails when verify policy requires dual material. ML-DSA-65 KATs. `receipt-key:<hex>` for an existing fixture key is unchanged. |
| 7. PKI | ADR 0066 N1: an ML-DSA CA when aws-lc-rs (or the issuance crate in front of it) can emit the algorithm identifiers. No hand-rolled X.509 signature encoding. | 2 | Testkit issues a chain and verifies it. A classical chain still verifies. `key_algorithm` is the existing open enum, not a parallel type. |
| 8. CLI and daemon | P-256-only issuance stops for new keys. Old P-256 identities still verify. | 2, and 7 when the key is a certificate; 6 when it is a raw signing key | A fixture P-256 identity still verifies. A new identity is not P-256-only. Daemon socket auth accepts both during the overlap. |
| 9. JOSE | Allowlist policy object for JWT and DPoP. | 2 | `none` and an unknown `alg` fail. Existing accepted tokens still verify. The allowlist type is what the verifier takes ([ADR 0178](../adr/0178-authorization-checks-are-proofs-the-compiler-can-see.md)), not a `bool` computed earlier. |
| 10. Release signatures | A PQ signature on release artifacts, beside current attestation. Algorithm is the §10 choice, recorded in the PR description before code. | 6, and the §10 decision | An artifact in CI carries the new signature and the previous attestation. Removing either fails the release check that this PR adds. |

PR 3, PR 4, PR 6, PR 7, and PR 9 can proceed in parallel after PR 2. PR 5
waits for PR 4. PR 8 waits for PR 7 or PR 6 as the table says. PR 10 waits
for PR 6 and for a written choice between LMS/XMSS and ML-DSA.

### PR 5 policy for `noble-post-quantum-patched`

The vendored npm override is unused today. PR 5 **MUST** end in one of these
states, and the PR body **MUST** say which:

1. **Remove** the override. Preferred when the browser does not seal with a
   KEM, or when the Wasm client is the Rust combiner compiled to Wasm (one
   implementation, the §5 vectors).
2. **Vet and adopt**, only if all of the following are in the PR: the upstream
   version, the patch diff, who maintains the fork, a license check, and a
   run of the §5.3 cross-test vectors showing byte-identical `ss_hybrid` and
   v2 AEAD keys. A review that only says "the package exists" is not a vet.

Leaving the override unused after PR 5 is not an outcome. Adopting it
without the vector run is not an outcome.

## 9. Testing and evidence

Each proof gate in §8 is the minimum. The following cross-cutting rules apply
to every PR.

**Frozen v1 fixtures.** Vectors for xkeys v1, native envelopes, and shares
are captured before the writer flips and checked in as bytes plus the
recipient secret the test needs. CI opens them. CI **MUST NOT** regenerate
them from the code under test. A v2-only opener fails this gate.

**Dual-read.** Property tests cover v1 round-trip, v2 round-trip, v1
ciphertext opened by the v2-aware reader, and a v2 ciphertext rejected by a
function that only implements v1. Wrong recipient, truncated input, and a
flipped tag bit stay failures.

**TLS.** PR 3's handshake test is an integration test of
`transport-security`, not a mock of the provider. It asserts the negotiated
group.

**Formal authorization.** New policy objects (`hybrid_required`, the JOSE
allowlist, the seal writer version, the receipt verify policy in §7) are
authorization decisions. They follow
[ADR 0178](../adr/0178-authorization-checks-are-proofs-the-compiler-can-see.md):
the type that performed the check is what the next function accepts.
Touchpoints that the PRs update rather than waive:

- [Formal auth verification](../security/formal-auth-verification.md)
- [Coverage table](../formal-verification/coverage-table.md)
- `docs/contributing/agent-instructions/formal-auth.json`

A new key agreement is not, by itself, a new authority proof. The policy
that *selects* the algorithm is.

**Exposure matrix.** [docs/security/exposure-matrix.md](../security/exposure-matrix.md)
gains rows for ML-KEM decapsulation keys, ML-DSA seeds, and the dual receipt
key, in the PR that introduces each secret. The rows say where the secret
lives, what it must not be logged as, and which test shows `Debug` or a
serialized form does not contain it. ADR 0149 is not relaxed to make room
for larger keys.

**Quality baseline.** No PR in this program lowers a coverage floor, adds a
lint allow, weakens `forbid(unsafe_code)`, or edits
`tests/dependency_fence.rs` so that `transport-security` or aws-lc-rs becomes
reachable from a Wasm or browser build. If aws-lc-rs needs a build flag, the
flag is scoped to the native crates that already depend on
`transport-security`. A baseline change is a separate decision, not a line
in a PQC pull request.

**KAT ownership.** NIST vectors and the in-tree cross-test vectors are
required evidence for PR 4, PR 5 (if a second language seals), PR 6, and PR
7. They are not optional follow-ups.

## 10. Open questions

These are unresolved on purpose. An implementation PR **MUST NOT** pick an
answer by coding it.

1. **NSS parameter sets.** Some buyers will cite PP-26-4956 and require
   ML-KEM-1024 and ML-DSA-87, and will require `SecP384r1MLKEM1024` (`0x11ED`)
   if they configure a hybrid at all. The default stays X25519MLKEM768 and
   ML-DSA-65. The open question is whether an NSS *deployment profile* (a
   second column of ids, the same seal version, different `kem_alg_id` and
   signature parameter) is in scope for a later phase, or whether those
   deployments are out of market. Until that is decided, `ml-kem-1024`,
   `ml-dsa-87`, and `secp384r1mlkem1024` stay `external` and **MUST NOT** be
   written by PRs 3–8.

2. **Release signing: LMS/XMSS or ML-DSA.** CNSA 2.0 names LMS and XMSS for
   software and firmware and also names ML-DSA-87 for signatures generally.
   Stateful hash signatures need a state story (no reuse of a leaf index, a
   defined backup rule, exhaustion behavior) that a CI signer does not have
   today. ML-DSA matches the receipt work and does not carry leaf state.
   PR 10 does not start until this choice is written down. The default
   recommendation, if a decision is needed to unblock, is dual-sign with
   ML-DSA-65 next to the existing attestation, and to treat LMS as a later
   profile. That recommendation is not a decision.

3. **ChaCha and SHA-256 against a strict CNSA profile.** This program keeps
   XChaCha20-Poly1305 and HKDF-SHA-256. A profile that insists on AES-256-GCM
   and SHA-384 can be expressed with `aead_alg_id` and a later KDF id. It is
   not the default, and no PR should flip the default "because CNSA". Whether
   any real deployment will set that profile is open. Both algorithms stay
   **keep** in §3 so the choice remains available without a format break.
