# opensesame-xkeys

X25519 recipient keys and authenticated encryption for end-to-end-encrypted
task-bus payloads. `seal` encrypts to a recipient's public key with an
ephemeral X25519 key, HKDF-SHA256 and XChaCha20-Poly1305; `open` reverses it
with the recipient's key pair. The keys are client-held.

Two foreign formats that need the NaCl box live here too: `nacl_box` itself, and
the NATS `xkv1` auth-callout envelope.

## Where it fits

- **Used by:** [`opensesame-task-bus`](../task-bus) (`src/envelope.rs`),
  [`opensesame-nats-callout`](../nats-callout) (`xkv1`),
  [`opensesame-pm-bridges`](../pm-bridges) (`nacl_box`, KeePassXC) and the fuzz
  crate [`tests/fuzz/cargo`](../../tests/fuzz/cargo) (`xkeys_envelope`).
- **Builds on:** no workspace crates (`x25519-dalek`, `chacha20poly1305`,
  `hkdf`, `sha2`, `zeroize`; `crypto_secretbox` for the box, and `nkeys` with the
  `xkv1` feature).
- Hard rule: this crate never uses the Host connection seal key, the deployment
  seal key, or any broker credential-wrapping key.
- `seal` and `open` are not the NATS `xkv1` envelope: that format is the
  server's, and only the `xkv1` module speaks it.
- `nacl_box` replaces the `crypto_box` crate, which has no release on a
  `curve25519-dalek` fixed for RUSTSEC-2026-0620. Its bytes are pinned by the
  published `crypto_box` vector and by an envelope the former `nkeys` 0.4.5
  sealed. It refuses small-order peer keys, as libsodium does.

## Surface

| Item | Role |
|---|---|
| `XKeyPair` | `generate`, `from_secret_bytes`, `public_bytes`, `public_key`; the secret half is zeroized on drop |
| `seal(plaintext, &PublicKey) -> Result<Vec<u8>, XkeysError>` | Output: `version (1) \|\| ephemeral_pk (32) \|\| nonce (24) \|\| ciphertext+tag` |
| `open(sealed, &XKeyPair) -> Result<Vec<u8>, XkeysError>` | Refuses an unknown version, a short blob, or a failed tag |
| `SEAL_VERSION` | `1` |
| `nacl_box::NaclBox` | `new(&PublicKey, &StaticSecret)`, `seal`, `open`: libsodium `crypto_box_easy` |
| `xkv1::CurveKey` (feature `xkv1`) | `generate`, `from_seed`, `seed`, `public_key`, `seal`, `open` |
| `XkeysError` | `Aead`, `Kdf`, `UnsupportedVersion`, `Truncated`, `PublicKeyLength`, `WeakPublicKey`, `MalformedNkey` |

## Develop

```bash
cargo test -p opensesame-xkeys --all-features
```

Property tests use `proptest`; saved failure seeds are in
[`proptest-regressions/`](proptest-regressions) and re-run first.

## Related

- [ADR 0042](../../docs/adr/0042-nats-taskbus-auth-callout-and-xkeys.md) — NATS task bus, auth callout and xkeys
