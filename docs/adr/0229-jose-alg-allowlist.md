# ADR 0229 — JOSE verification takes an alg allowlist

- **Status:** Accepted
- **Date:** 2026-12-03
- **Builds on:** [ADR 0178](0178-authorization-checks-are-proofs-the-compiler-can-see.md)

## Context

Identity-plane JWT and DPoP verifiers each kept a local list of signature
algorithms. A boolean "allow this algorithm" flag, or a raw string list checked
again at every call site, can drift: one path can start accepting `none` or an
unregistered name while another still rejects it.

## Decision

Verification takes a `JoseAlgAllowlist`. The type is a nominal class. A boolean
and a raw `string[]` are not that type. `none`, the empty set, and any name
outside the closed set of algorithms this product already verifies cannot be
constructed. Callers that read JSON use `parseJoseAlgAllowlist`, which fails
closed on those names.

The closed set is ES256, EdDSA, Ed25519, RS256, and PS256. Each verifier uses
a preset of that set: ID-JAG (ES256, RS256, PS256), service assertions and
org / logout tokens (ES256, RS256), Self-Issued ID Tokens (ES256), and DPoP
(ES256, Ed25519, EdDSA). Omitting the parameter still enforces the preset. A
caller may pass a narrower allowlist. No new IANA `alg` value is added.

The Identity issuer pins `enabledJWA.dPoPSigningAlgValues` from the DPoP
allowlist so a future library default cannot widen DPoP. Issuer ID tokens stay
RS256.

## Consequences

`none` and unknown algorithms fail before a key is fetched. Tokens that verify
today with ES256, and with RS256 where that algorithm was already accepted,
still verify. Adding a later registered algorithm is a change to this
allowlist, not a parser exception. The property is conformance-tested and
formally unproved.
