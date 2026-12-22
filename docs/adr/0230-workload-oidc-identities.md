# ADR 0230 — Workload identities: platform OIDC in, config values and transit sealing out

- **Status:** Accepted
- **Date:** 2026-12-05
- **Builds on:** [ADR 0005](0005-authority-handle-connectionref.md), [ADR 0033](0033-federated-identity-admission.md), [ADR 0052](0052-host-sealed-config-value-store.md), [ADR 0157](0157-logs-and-events-carry-no-secrets.md)
- **Implements part of:** [credential broker](../design/credential-broker.md)

## Context

A CI job or a serverless function that needs a project's config values has two
options today, and both are poor. It can hold an operator token, which is a
long-lived secret in exactly the place the product exists to keep secrets out
of. Or it can wait for a sync target to copy the values into its platform's
own environment, which does not serve a workload that picks one tenant's
config at request time, and does not help a workload that needs to keep its
own state encrypted.

Every platform these workloads run on already mints a short-lived OIDC token
that says who the workload is: GitHub Actions (`token.actions.githubusercontent.com`,
`repo:<owner>/<repo>:ref:<ref>`), Vercel Functions (`oidc.vercel.com/<team>`,
`owner:<team>:project:<project>:environment:<env>`), and any other OIDC issuer.
The credential broker design names this exchange as target work.

## Decision

1. **A workload identity is a row an owner writes.** It belongs to one project
   and names an exact issuer (HTTPS, or loopback HTTP for development), an
   exact audience and a subject rule: an exact `sub`, or a prefix ending in
   one `*` that holds at least two complete segments (`repo:acme/*`,
   `owner:acme:*`). GitHub Actions and similar issuers serve everyone, and the
   caller picks the audience, so the subject alone says whose workload it is:
   `repo:*` would admit every repository on the platform and `repo:acme*`
   would admit `repo:acme-evil/app`. Both are refused when the row is created
   and match nothing if a row holds one. It grants one or both of:
   - **config read**: one config environment and a list of config slugs (or
     `*` for every config in that environment);
   - **transit**: a list of key names.

   Creating, listing and deleting rows is the project-config boundary:
   `Manage` to create or delete, `Metadata` to list. The row carries no
   credential, so nothing in it is sealed.

2. **The token proves itself to the row, never the reverse.** The exchange
   routes take the row id in the path and the token in the body. The issuer
   comes from the row, stored and compared exactly as the owner wrote it
   (a trailing slash included); the Host fetches that issuer's discovery
   document, requires the document to name the same issuer and its JWKS to
   share its origin, and verifies the signature (RS256 or ES256, a published
   `kid`, a key of proof strength), `iss`, `aud`, `exp`, `nbf`, `iat`, a
   lifetime of at most two hours and the subject rule. Keys are cached per
   issuer for ten minutes. A fetch is made by one request at a time per
   issuer, others waiting for its result, and at most once per 30 seconds
   whether it succeeds or fails, so neither an unknown `kid` nor an
   unavailable issuer turns requests into outbound traffic. Every refusal
   before the grant check answers the same `401 workload_unauthorized`,
   whichever check failed and whether or not the row exists.

   Verification lives in the connection broker, and it is the only way to a
   `VerifiedWorkload`. Config read and transit take that proof, never a row
   (ADR 0178): a caller cannot reach them with a row it looked up or built.

3. **Config read is the explicit export grant ADR 0005 requires.** A verified
   workload may read the resolved values (inheritance and references applied,
   as sync egress sees them) of a config whose slug and environment its row
   grants. A config outside the grant answers exactly as a missing config
   does. ADR 0052's value API stays write-only for every other caller; this
   route is the only read path and it serves no session, agent or browser.
   Responses are `Cache-Control: no-store`; the log line names the workload,
   the config and the key count, never a value.

4. **Transit seals with a key the workload never holds.** `seal` and `open`
   run the broker's authority envelope (a fresh data key per record, wrapped
   by a KEK derived from the deployment seal key) with associated data
   binding organization, project, key name and a caller-chosen context.
   Ciphertext opens only for the same project, key name and context, so a
   workload can keep encrypted state in storage it does not trust without a
   key of its own. Two workloads in one project granted the same key name
   share it, which is how a CI deploy and a runtime read the same state.

## Consequences

- A workload on GitHub Actions or Vercel needs no stored OpenSesame secret.
- The Host makes outbound HTTPS requests to issuers an owner configured. The
  issuer is never taken from a token. Requests use the broker's pinned egress
  client: the host is resolved once, only globally routable addresses are
  dialled (so an issuer cannot point the Host at its own network), no proxy,
  no redirects, and documents are capped at 64 KiB. A plain-http loopback
  issuer is accepted only by a deployment without production safeguards.
- Transit keys rotate with the deployment seal key (ADR 0032 §7). There is no
  per-key rotation or version yet; a ciphertext carries no key version.
- Not in this change: proof-bound broker sessions (DPoP) from the credential
  broker design, a durable `secret.value.materialized` changelog event,
  Pages and CLI surfaces for managing workloads (ADR 0065 parity), and a
  tutorial (ADR 0163). Until they land, workloads are managed through the
  Host API.
