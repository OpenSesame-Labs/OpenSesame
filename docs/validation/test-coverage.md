# Test coverage

OpenSesame uses complementary test types rather than treating line coverage as
a proxy for security. The commands below are local, deterministic gates unless
they explicitly require a live service.

| Test type | Evidence | Command |
| --- | --- | --- |
| Atomic unit | Vitest suites in 67 TypeScript workspaces; Rust unit tests across the workspace | `npm test`; `cargo +1.88.0 test --workspace --all-targets` |
| Snapshot / characterization | Vitest `__snapshots__` (Verify equivalent) for the Pages keymap, app-core guest surfaces, duress unlock and vault import formats, agent-protocols rendering, audit redaction and control-plane pages; `insta` snapshots in the daemon and the CLI's browserpass/gopass golden tests; Playwright pixel baselines | `npm run test`; -w @opensesame/pages `npm run test`; -w @opensesame/app-core `npm run test`; -w @opensesame/agent-protocols `npm run test:visual` |
| Contract | OpenAPI/WIT schemas and PACT transport/adversarial suites documented in `pact.md` | `npm run test:integration`; `npm run test:task-access` |
| Chaos | Concurrent append, replay, fail-closed, stale-state, partial-failure, and outbox retry scenarios in the PACT suites | `npm test`; `npm run test:integration` |
| Fuzz / property | Rust libFuzzer targets (including the connector-discovery parsers: `mcp_config`, `ini_parse`, `whois_response`, `promote_request`), Jazzer.js targets, proptest, and bounded proof gates | `npm run audit:fuzz`; `npm run test:fuzz`; `npm run audit:kani`; `npm run audit:shuttle` |
| Dependency budget | Daemon/discovery dependency closure pinned against the ADR 0048 §5 allowlist; credential-exchange surface (sqlx, oauth2, jsonwebtoken, chacha20poly1305, task bus) kept off the daemon and the invoke-through/authn crates | `npm run audit:daemon-deps` |
| Behavior / functional | `*.behavior.test.ts` Given/When/Then journeys (control-plane ceremonies, guest login); Playwright and live battle tests | `npm test`; `npm run test:e2e`; `npm run verify` |
| Mutation | Stryker/Vitest over credential redaction, URL trust boundaries, and the audit metadata redaction + tamper-evidence chain (`packages/audit`); cargo-mutants over a scoped set of Rust files (redaction, task-bus validation, relay, connection-detect, human-vault, sealed-store attachments, PKI policy/revocation/bundle, the certificate issuer model and the storage crate, per `npm run test:mutation:rust`). Duress unlock gates are covered by unit/PACT/behaviour suites first — add to `tools/mutation/stryker.config.json` only after a scoped `npm run test:mutation:ts` proves 100% kill. | `npm run test:mutation` |

## Measured non-regression gates

`npm run test:coverage` measures every package directly under `apps/`,
`packages/`, `examples/`, `tests/` and `tools/` whose test script runs
`vitest run` (65 today), plus all Rust workspace targets. Packages whose test
script does not run `vitest run` (today `apps/android` and
`packages/env-spec-bridge`) are excluded from the TypeScript measurement; the
gate prints a loud warning listing every excluded package so the gap stays
visible. Workspace members nested deeper (`tests/fuzz/jazzer`,
`tools/oxlint/anti-slop`) are not scanned. The
floors ratchet to roughly one point below the measured baseline, not an
inflated claim:

- TypeScript (repository-wide): statements 85%, branches 78%, functions 87%,
  lines 87% (env overrides `TS_COVERAGE_STATEMENTS`, `TS_COVERAGE_BRANCHES`,
  `TS_COVERAGE_FUNCTIONS`, `TS_COVERAGE_LINES`).
- TypeScript (per package): every measured package must have at least 50%
  lines coverage (env override `TS_COVERAGE_PACKAGE_LINES`), so the
  repository-wide aggregate cannot hide a hollow package.
- Rust: lines 69%, functions 67%.
- Mutation: the selected TypeScript and Rust security slices must have no
  surviving mutants.

These are repository-wide ratchets. Raise them as coverage lands; never lower
them to make a change pass. The repository owner lowered the TypeScript floors
once, on 2026-12-27, to the coverage measured the day before. The old floors
dated from August, and recent weekly runs had failed before they reached this
check. New or changed trust-boundary code should have focused behavior and
mutation coverage even when the global floor passes.

Measured on 2026-08-19: TypeScript statements 95.58%, branches 89.52%,
functions 95.82%, and lines 96.64%; Rust lines 69.83% and functions 67.96%.
Measured on 2026-12-26: TypeScript statements 85.62%, branches 78.44%,
functions 87.90%, and lines 87.91%.
UI behavior is also exercised by Playwright and visual snapshots, which these
unit-coverage reports do not instrument.

That run killed 110/110 TypeScript mutants and 12/12 Rust mutants in the
selected credential-redaction and URL/task-validation boundaries.

**Measured again on 2026-08-24 at `47cd090`: 805 TypeScript mutants killed, 11
timed out, 0 survived — 100.00%, gate green.** The slice has grown from 5 files
to 10 since August 19, so the count moved with it; the score did not. Pin the
commit when you record a figure: an earlier run the same day reported 807, and
the two mutants between them are simply source that changed in between.

**Measured 2026-09-01:** `apps/pages/src/lib/keymap.ts` and
`apps/pages/src/lib/tree-motion.ts` joined the slice at **100.00%** (433 killed,
1 timeout, 0 survived) under a scoped `--mutate` of those two files. The score
was re-run before the mutate-list entry landed.

**Measured 2026-09-02:** `packages/control-plane/src/ui/agent-auth-pages.ts` joined
the slice at **100.00%** (31 killed, 0 timeout, 0 survived) under a scoped
`--mutate` of that file. Adjacent AgentAuth files (`agent-auth-tokens.ts`,
`agent-registration.ts`, `agent-auth-scopes.ts`) stay out of the list: they
still have equivalent mutants in typed status tables and constant-to-constant
assertions, and a mutate-list entry whose gate is not 100% is a false green.

**Measured 2026-12-23:** all 24 files, 2181 killed, 15 timed out, 0 survived:
**100.00%**, in three runs that together cover the list. The weekly release had
reported 497 survivors, mostly because the check loaded too few suites.

Worth recording is what happened in between rather than the two numbers. Files
joined `tools/mutation/stryker.config.json` without the gate being re-run, and when it next
was, on 2026-08-22, it stood at **90.77%** — 31 surviving and 11 uncovered
mutants against a `break: 100` threshold. One file was at 70.59% only because
its test file could not execute under `tools/mutation/vitest.mutation.config.ts`'s `node`
environment at all, so its mutants were never really being measured. A
mutate-list entry whose gate has not run reads as covered while measuring
nothing, which is the one failure mode this gate exists to prevent.

So: **re-run `npm run test:mutation:ts` whenever you add a file to
`tools/mutation/stryker.config.json`, and update the figure above.** The gate is cheap
relative to what a stale entry costs.

The Rust half of both `test:coverage` and `test:mutation` was not re-measured
here — `cargo-llvm-cov` and `cargo-mutants` were absent on that machine, and
both gates fail loudly rather than reporting a number they did not compute.
The August 19 Rust figures stand until someone re-runs them.

## What belongs in the mutation slice

The `mutate` list in `tools/mutation/stryker.config.json` is deliberately small: files where a
surviving mutant means a security decision stopped being made and nothing
noticed. `services/identity-link.ts` joined it on 2026-08-22 (82/82) — it is the
single place both federated surfaces decide whether an upstream identity may
attach to a principal.

`interactions/federated.ts` is deliberately **not** in the slice, and the
reasoning is worth recording rather than rediscovering:

- Roughly half its surviving mutants are verbatim error-copy strings and
  `{ cause }` literals. Driving those to zero means asserting user-facing
  wording character by character, which couples the suite to copy and turns
  every message tweak into a failing gate — cost without a security gain.
- Its behaviour is already held by suites that outlast wording changes: a chaos
  suite that injects one broker fault per case, a PACT suite pinning the order
  of the fail-closed checks, a fuzz target over the cookie parser, and ~99%
  line coverage.

Reconsider that if the file ever sheds its message strings, or if a bug lands
in it that the existing suites did not catch.

**Before adding any file to the slice**, check whether a source-oracle test
(`assertSourceOrder`) reads it. Stryker instruments what it mutates, so the
literal source no longer matches and the dry run fails with an opaque
"failed tests in the initial test run" naming no test. See the guard in
`packages/control-plane/src/__tests__/federated-leg.pact.test.ts`.

Snapshot updates are always explicit. Use Vitest's `-u` or
`VISUAL_UPDATE=1 npm run test:visual`, inspect the diff, and commit only intended
behavior changes.

## Measured 2026-09-15 — SIOP

> Status (2026-10-08): the figures and test count in this section are from the
> 2026-09-15 run. `packages/siop-v2` has since gained discovery and
> relying-party suites (`discovery*.test.ts`, `rp*.test.ts`), so its coverage
> and case count are no longer these numbers.

Focused `@opensesame/siop-v2` coverage (v8, `src/**/*.ts` only):

```bash
npm run --dir packages/siop-v2 exec vitest run --coverage --coverage.provider=v8 \
  --coverage.include='src/**/*.ts' --coverage.reporter=text-summary \
  --coverage.reporter=json --coverage.reportsDirectory=../../coverage/siop-v2
```

| Metric | Measured |
| --- | --- |
| Statements | 86.99% (388/446) |
| Branches | 82.81% (294/355) |
| Functions | **100%** (52/52) |
| Lines | **90.45%** (360/398) |

Well above the 50% per-package lines floor. Property coverage lives in
`request.property.test.ts` (fast-check); adversarial coverage in
`security.adversarial.test.ts` and `token.adversarial.test.ts`; fragment
contract coverage in `response.test.ts`. Identity hosted bridge PACT lives in
`packages/control-plane/src/__tests__/siop-bridge.pact.test.ts`
(`npm run verify:siop`). -w @opensesame/control-plane

Approximate CRAP (branch-outcome complexity × uncovered³) after the response
and validity extractions — lower is better; pure decision modules sit at their
complexity floor because coverage is 100%:

| File | Stmt % | Approx CRAP |
| --- | ---: | ---: |
| `request.ts` | 74.7 | 118 |
| `id-token.ts` | 87.1 | 83 |
| `response.ts` | 93.5 | 65 |
| `validity.ts` / `issuer.ts` / `audience.ts` / `link-profile.ts` | 100 | = complexity |

Scoped Stryker (`break: 100`) was run one file at a time — the CLI applies a
single `--mutate` path per invocation:

| File | Killed | Survived | Timeout | No cov | Score | In `tools/mutation/stryker.config.json`? |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `packages/siop-v2/src/issuer.ts` | 82 | 0 | 0 | 0 | **100%** | **Yes** |
| `packages/siop-v2/src/audience.ts` | 29 | 0 | 0 | 0 | **100%** | **Yes** |
| `packages/siop-v2/src/validity.ts` | 67 | 0 | 0 | 0 | **100%** | **Yes** — epochs / `i_am_siop` / freshness extracted from `id-token.ts` |
| `packages/siop-v2/src/link-profile.ts` | 43 | 0 | 0 | 0 | **100%** | **Yes** — challenge profile + email-join refuse for ADR 0117 |
| `packages/siop-v2/src/id-token.ts` | — | — | — | — | — | **No** — mint/verify/JOSE orchestration; decision branches live in the modules above |
| `packages/app-core/src/lib/siop-authority.ts` | 48 | 27 | 0 | 9 | 57.14% | **No** — jsdom ceremony path; optional-chaining / string-copy survivors |
| `packages/control-plane/src/services/siop-verify.ts` | — | — | — | — | — | **No** — take/restore/audit orchestration held by PACT; profile decisions in `link-profile.ts` |

Scoped runs (2026-09-15):

```bash
npm exec -- stryker run --mutate packages/siop-v2/src/issuer.ts
npm exec -- stryker run --mutate packages/siop-v2/src/audience.ts
npm exec -- stryker run --mutate packages/siop-v2/src/validity.ts
npm exec -- stryker run --mutate packages/siop-v2/src/link-profile.ts
```

`packages/siop-v2` unit tests: **88** cases across issuer, audience, validity,
link-profile, token, token.adversarial, response, matrix, property, and
adversarial suites. `tools/mutation/vitest.mutation.config.ts` runs each
package's suites under that package's own Vitest config, so they boot under
Stryker as they do under `npm test`.

The suites are chosen in that config and not with Stryker's `testFiles` option.
With `testFiles` set, Stryker 10 switches every mutant on after its module has
loaded, so a mutant in module-level code (an allowlist, a policy table, a Content
Security Policy string) reads as survived whatever the tests assert.
