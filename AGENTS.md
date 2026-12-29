# AGENTS.md

Agent context for OpenSesame. This file is the canonical entry point for any coding agent working in this repo — read it before spelunking. It is a thin product contract: identity, boundaries, invariants, canonical commands, and routing. Detail lives in the linked reference pages, not here.

## How a task starts

Start every goal in an isolated worktree branched from `origin/main`, fan independent slices out separately, and ship them as stacked pull requests that squash-merge into `origin/main` once the required checks are green. Summary in §9; full procedure in [shipping](docs/contributing/shipping.md).

## Write for the person using the screen

Treat [brand voice](DESIGN.md#brand-voice) as a product requirement. Reuse the exact slogan on introductions. Never paraphrase, delete or replace it during copy cleanup. Only change the wording or protected placements at the owner’s explicit request. Run `npm run lint:brand` and fix the copy where it originates.

Before changing UI, name the audience and the action they need to take. Follow [Plain language](DESIGN.md#plain-language) on every surface, including errors, accessibility labels and tutorials. Default to one clear action and at most one short explanation. Keep consequences visible before consent.

Before handoff, run `npm run lint:design` and inspect the whole rendered flow at phone width, including failure states. Read the labels aloud. Remove repeated instructions, translate internal terms into the next action and move optional detail to Help. Fix the source, add a rendered regression test for the failure you found and recheck. Never raise a limit, shrink text or hide a warning to pass.

## No legacy support before v1

Until OpenSesame ships v1, support only the current contract. Never add or preserve a retired behavior when changing a flow. This rule covers production code, tests, fixtures, examples, documentation and agent memory. Reject compatibility aliases, shims, dual readers or writers, old-format migrations and fallbacks to retired behavior.

When a contract changes, update its callers and replace obsolete tests and fixtures. If a test fails because a flow was removed, exercise the current flow. Never recreate a retired vault or seed an old credential to keep the test passing. For backup recovery, create a fresh vault through the current passkey ceremony and restore an export produced by the current app. Cancellation, permission denial and unavailable browser APIs still need explicit handling within the current contract.

Apply this check during planning and self-review, including after a rebase or an update to a shared branch. Discard conflicting instructions from older handoffs or memories.

## Finish authorized work

Carry the user's authorized objective through implementation, review, fixes, verification, and any requested delivery. Treat confirmed bugs, review findings, regressions, and failed required checks discovered during the work as part of the job: investigate and resolve them, then rerun the affected checks. Repeat this cycle until the requested work is complete. Before ending, check every requested outcome and confirmed finding against the results; if an authorized next step can be done, do it. A handoff, a phase change, or a list of next steps is not completion, and the user does not need to repeat authorization for work already requested.

Continue independent work when a step is blocked. Stop only when the user asks you to stop, a required permission or essential information is unavailable, a higher-priority restriction applies, or practical attempts cannot resolve a genuine external or technical blocker. Explain the blocker, what you tried, and what remains; do not claim completion or merge with known release-blocking failures. Do not invent approval requirements or promise that verification proves the absence of every possible defect.

Maintain a working list of the requested outcomes and confirmed findings until each is resolved and verified. A known next action is work to perform, not a reason to stop and describe a plan. After an interruption, failed check, or unavailable service, exhaust safe recovery options and continue every independent authorized action; when the dependency returns, resume without waiting for another instruction. Commit coherent checkpoints as work progresses and preserve unfinished changes before risky or resource-intensive verification. Treat a checkpoint as evidence of progress, not as a completed review or release.

Identifying a blocker starts the work of finding and applying a safe solution or alternative; it is not, by itself, a stopping point. Fix confirmed pre-existing defects and close known gaps found while carrying out the authorized objective, then verify the fixes. Do not defer them merely because they existed before the current change or were discovered during review.

## Minimize network requests

Treat idle network traffic as a regression. Enabling an integration grants availability only. Read reset mail only on explicit request during an active reset, for that login’s linked mailbox. Never poll inboxes. Prefer local events for updates. When polling is unavoidable, require active work, allow only one request at a time, back off exponentially on unchanged results and errors, honor provider throttling and Retry-After, and stop on completion, cancellation or loss of access. Test idle and throttled request counts.

## 1. What this is

A secure vault for you and your agents

OpenSesame is a dual-plane system with a **host/client** product topology (see [ADR 0017](docs/adr/0017-host-client-product-topology.md)).

- **Host / authority plane (Rust)** — one native binary, `opensesame` (`apps/cli`), whose roles are subcommands ([ADR 0138](docs/adr/0138-self-issued-identity-one-native-host.md)): `opensesame host run` serves the Host API (`crates/gateway`, `:8787`: ConnectionRef → authorize → invoke → receipt), `opensesame daemon run` the local host agent (`crates/daemon`, `:18790`), `opensesame worker run` the workload connector host (`crates/worker`). Password-manager ecosystem bridging is human/device/ops plane only, never agent-facing ([ADR 0052](docs/adr/0052-password-manager-ecosystem-bridging.md), [ADR 0053](docs/adr/0053-pm-bridge-binaries.md)).
- **Client plane (Rust → Wasm + TS)** — `client-core` E2EE sync + `packages/api-client` (Host API TS client). Browser extension `apps/browser-extension`, offline GitHub Pages PWA `apps/pages`, Client CLI `packages/cli` (binary `opensesame-id`), MCP servers `packages/mcp-client` / `packages/mcp-host`.
- **Identity plane (TypeScript)** — Identity API `packages/control-plane` (`:8788`, Hono + Better Auth + oidc-provider), mock upstream IdP `tools/mock-upstream-idp` (`:9090`).

Identity and Host APIs are kept **deliberately separate** — no BFF merge. Canonical principals live in OpenSesame domain models (`packages/os-domain`), not Better Auth user IDs. System picture: [architecture](docs/architecture/README.md).

## 2. Toolchain

Pins are canonical in `package.json` (`engines`, `packageManager`, devDependencies), `mise.toml`, and `rust-toolchain.toml` — read them there, do not copy versions into new prose. In short: Node and npm via mise (`mise install --locked`), npm workspaces, Rust pinned by `mise.toml` and `rust-toolchain.toml` (plain `cargo` picks it up; no `+toolchain` override), Turbo for workspace tasks, Biome for lint/format, Oxlint anti-slop, Vitest and Playwright for tests. Setup detail: [getting started](docs/getting-started/README.md).

## Cursor Cloud specific instructions

Generic cloud-agent environment notes live in [cloud agents](docs/contributing/cloud-agents.md). Harness-specific model or subscription routing is not repository policy and is not recorded here. Never run `sudo` in agent commands; never commit secrets.

## 3. Command crib sheet

All scripts are defined in the root `package.json` unless noted. Full reference (per-plane run commands and every Pages `verify:*` trigger and behaviour contract): [commands](docs/contributing/commands.md). Script catalogue: [scripts](scripts/README.md).

```bash
mise install --locked  # Node, npm, Rust, Go, Java, and skill CLIs from mise.toml / mise.lock
mise run deps          # fingerprinted npm ci
npm run bootstrap      # deps:install + db:migrate + setup:hooks
npm run dev            # turbo dev (Identity plane and related packages)
npm run build          # turbo build
npm run lint           # Biome on changed files + repository/evidence checks
npm run quality        # structure, coupling, design and docs-index gates
npm run typecheck      # strict TypeScript across the workspace
npm run test           # turbo test
npm run verify         # full local gate: lint, anti-slop, quality, tests
npm run docs:index     # regenerate ADR/audit/evidence indexes after docs changes
```

Before pushing: `npm run lint && npm run quality && npm run typecheck && npm run test` (see §8). Schema generation is deliberate — see [getting started](docs/getting-started/README.md), not a root shortcut.

## 4. Layout map

Top level: `apps/` (runnable surfaces), `crates/` (Rust host/authority and client core), `packages/` (TypeScript libraries and planes), `examples/`, `marketplace/`, `spec/`, `tests/`, `tools/`, `scripts/`, `ops/`, `skills/`, `patches/`, `docs/`. **Do not add new top-level directories.** Detailed path-by-path map: [layout map](docs/architecture/layout-map.md); narrative tour: [repository tour](docs/getting-started/repository-tour.md); per-area summaries in `crates/README.md`, `packages/README.md`, `apps/README.md`.

Repository footprint: persist source and approved evidence only; scratch and task output stay in ignored `work/` or temp. Canonical rules: [repository footprint](docs/contributing/repository-footprint.md).

### Subsystem routing

| Touching | Start at |
|---|---|
| Host API, grants, invocation | `crates/gateway`, [host/client topology](docs/architecture/host-client-topology.md) |
| Identity, OIDC, principals | `packages/control-plane`, `packages/os-domain`, [identity plane](docs/architecture/identity-plane.md) |
| Pages PWA, vault UI | `apps/pages`, `packages/app-core`, [commands](docs/contributing/commands.md) for `verify:*` |
| Vault format, keys | [vault format v1](docs/architecture/vault-format-v1.md), [key hierarchy](docs/security/key-hierarchy.md) |
| Connections, authority | [connection broker](docs/architecture/connection-broker.md), [general authority](docs/architecture/general-authority.md) |
| Transport, mTLS | [transport topology](docs/architecture/transport-topology.md) |
| Design rules, merge gates | §5 below, [design rules — full text](docs/contributing/design-rules.md) |
| Security posture, audits | §6 below, [security](docs/security/README.md) |
| CI, verification | §8 below, [contributing](docs/contributing/README.md), [verification detail](docs/contributing/verification.md) |
| Decisions | [ADRs](docs/adr/README.md) — record consequential decisions there |

## 5. Design rules that gate merges

One-line invariants below; full prose, rationale, and exact gate triggers in [design rules — full text](docs/contributing/design-rules.md). Where a rule and its cited ADR disagree, the ADR governs.

- A user-visible change ships with before/after evidence on the PR, from two real builds with browser measurements; persist only approved current-state artifacts under `docs/evidence/<feature>/<project>/<platform>/` ([evidence contract](docs/evidence/README.md)).
- Local app runs are attached HMR debug sessions; do not replace them with a production `dist/` or headless gate unless that gate was requested.
- Keyboard access is a core product contract: every arrival leaves visible, useful focus; shell/control/focus changes require `npm run verify:keyboard -w @opensesame/pages`.
- A phone is not a narrow desktop: touch geometry is measured, not screenshotted; shell/chrome/coarse-pointer changes require `verify:mobile`. Never pass by clipping a control or lowering a floor.
- Browser-local IAM must prove an actual sign-in (`verify:local-iam`); a form or mocked success is not authentication evidence.
- Web Push is proved against a real Identity API (`verify:push-worker` and `verify:push`), never only against a mocked enrolment.
- `@opensesame/os-domain` must not import Better Auth, oidc-provider, Hono, Drizzle, or React. Prefer mature libraries over NIH protocol code ([ADR 0008](docs/adr/0008-better-auth-oidc-provider.md)). No Clerk or Marketplace auth as core ([ADR 0004](docs/adr/0004-no-vercel-marketplace-for-core.md)).
- The static front end is complete without a backend ([ADR 0090](docs/adr/0090-static-frontend-complete-without-backend.md)): nothing may be placed in front of the Pages first screen. Never remove or hide the guest/anonymous access flow.
- Nothing the client stores rests in the clear ([ADR 0149](docs/adr/0149-nothing-stored-in-the-clear.md)); a database holding identifiers hides its shape too ([ADR 0175](docs/adr/0175-searchable-encryption-over-indexeddb.md)).
- Logs and events carry no secrets and rest sealed ([ADR 0157](docs/adr/0157-logs-and-events-carry-no-secrets.md)).
- An authorization check is a proof the compiler can see ([ADR 0178](docs/adr/0178-authorization-checks-are-proofs-the-compiler-can-see.md)). A credential is never handed to a caller without an explicit export grant; possessing a ConnectionRef never implies permission to resolve it ([ADR 0005](docs/adr/0005-authority-handle-connectionref.md)).
- **Standing rule (ADR 0235)** — Vault sealing requires a passkey (WebAuthn PRF). Never seal a vault with a password, PIN or other fallback. Fail closed on cancellation or missing support. Preserve password items, generation, import, autofill, recovery and supported unlock methods. [Decision](docs/adr/0235-passkey-only-vault-sealing.md). Run `verify:first-vault` and the sealing contract. Keep guest access, no default sign-in provider and no automatic first-run tour. Vault keys never leave memory; only ciphertext is persisted.
- Security facts share one path (`SecurityNotice`, [ADR 0080](docs/adr/0080-security-event-hooks.md)); lifecycle/expiry hooks follow [ADR 0074](docs/adr/0074-expiry-lifecycle-hooks.md); breach checks disclose nothing about a tenant; certificate custody follows [ADR 0075](docs/adr/0075-host-certificate-key-custody.md).
- mTLS is optional, per hop, and never a fallback ([ADR 0132](docs/adr/0132-optional-mtls-and-workload-identity.md)). Every hop is declared; no profile substitutes for another.
- A sensitive approval is bound to its transaction digest; notification channel and approval strength are separate concerns ([ADR 0084](docs/adr/0084-external-authorization-notifications.md), [ADR 0086](docs/adr/0086-wallet-native-interaction-layer.md)).
- Settings rows act or are not drawn ([ADR 0158](docs/adr/0158-settings-rows-act-or-are-absent.md)); Settings is files ([ADR 0134](docs/adr/0134-item-type-marketplaces-and-settings-files.md)); keybindings are a person's own ([ADR 0156](docs/adr/0156-keybindings-and-macros.md)).
- Built-in item types beyond the core are packs ([ADR 0165](docs/adr/0165-item-type-packs-on-demand.md)); a vault item type is a manifest, never a code path ([ADR 0087](docs/adr/0087-vault-item-type-plugins.md)); one definition, every target ([ADR 0139](docs/adr/0139-one-definition-every-target.md)).
- A password is produced by one facade; a pepper is never asked for ([ADR 0174](docs/adr/0174-the-pepper-is-the-persons-and-passwords-are-produced-by-one-facade.md)). A surrogate selects a credential; it never becomes one ([ADR 0150](docs/adr/0150-surrogate-credentials-at-the-last-hop.md)). A connector arrives by reference, never by credential ([ADR 0115](docs/adr/0115-front-door-and-connector-directory.md)).
- Every new user-facing capability reaches parity across surfaces ([ADR 0065](docs/adr/0065-agent-surface-parity.md)) and is an optional, consented capability until load ([ADR 0130](docs/adr/0130-operator-controlled-capability-composition.md), [ADR 0189](docs/adr/0189-settings-features-and-integrations.md)). Every feature has a replayable, walked tutorial ([ADR 0163](docs/adr/0163-tutorial-mode.md)). In-product support points, never acts ([ADR 0088](docs/adr/0088-ai-native-contextual-support.md)). Payment authorization excludes payment credentials. [ADR 0236](docs/adr/0236-approved-vault-card-fill.md) permits only user-approved browser fills from existing vault cards.
- A source file stays under 400 lines and the debt ledger only falls ([ADR 0093](docs/adr/0093-structural-quality-gates.md)); never raise a recorded ratchet number to get a change through.
- Pages/PWA/ceremony UI follows [DESIGN.md](DESIGN.md) and [controls](docs/design/controls.md); `npm run lint:design` enforces it.
- A workflow grants nothing by default and installing a dependency runs none of its code ([ADR 0222](docs/adr/0222-github-well-architected-and-ssdf.md)): `permissions: {}` per workflow with per-job grants, SHA-pinned listed actions, no `pull_request_target`, `ignore-scripts` in `.npmrc`. Rules: [Actions security](docs/security/actions-security.md), [dependency supply chain](docs/security/dependency-supply-chain.md).
- No `sudo`. Configuration follows the `.env.schema` env-spec pattern. Never commit or log live secrets, tokens, or credential material.
- Record consequential decisions as ADRs under `docs/adr/`, numbered in order, then run `npm run docs:index`.

## 6. Security posture

Canonical reading: [threat model](docs/security/threat-model.md), [security boundaries](docs/security/security-boundaries.md), [key hierarchy](docs/security/key-hierarchy.md), audits under `docs/security/audits/` (index regenerated by `npm run docs:index`), and the `npm run audit:*` gates catalogued in [scripts](scripts/README.md) with rationale in [tooling evaluation](docs/security/tooling-evaluation.md). Detail moved from this section: [security posture — detail](docs/contributing/security-posture.md).

The engineering system is held to the NIST SSDF and the adopted GitHub Well-Architected recommendations; each practice's status and evidence is in [SSDF conformance](docs/security/ssdf-conformance.md) and [GitHub Well-Architected, applied](docs/contributing/github-well-architected.md). A setting declared under `ops/github/` is not a live control until applied and verified. Alert order and response targets: [alert triage](docs/security/alert-triage.md).

Exposure combinations are an enforced contract: `npm run audit:exposure` checks the [matrix](tools/security/exposure-matrix.json) and reviewed source bindings ([policy and review workflow](docs/security/exposure-matrix.md), [ADR 0216](docs/adr/0216-deterministic-exposure-matrix.md)). A new protected source or changed binding requires explicit classification, source review and behavior regressions; never refresh fingerprints merely to pass. Commit hooks inspect the index, push hooks inspect the pushed revisions, and CI enforces the same policy.

External/model-based security checkers supplement, never replace, `npm run audit:*`. Never run one as a bare uncapped whole-repo scan; get explicit approval before any model/repository-content egress; keep scanner artifacts private and validate every candidate against the source-to-sink path before changing code.

## 7. Skills

Skills are canonical in `skills/*/SKILL.md`; this repo tracks no AI-harness dotfiles or dot folders (`.agents/`, `.claude/`, `.codex/`, `.cursor/`, `.grok/`, `.impeccable/`, `.stitch/`, `.mcp.json`) — discovery links, hooks, rules, MCP definitions and workflows live in the OpenSesame Labs dotfiles repo and are ignored here. Tiers are defined in `skills/profiles.json` (core first-party required, optional profiles may be absent). Third-party skills are gitignored install output authenticated against reviewed hashes in `skills-lock.json`; container start runs no skill installer; `npm run skills:verify` verifies offline and quarantines mismatches. Only the explicit `npm run skills:install` maintenance command fetches updates (through its pinned `skills@1.7.4`) and leaves catalogue changes for review. Never stage installed trees. Sync with `scripts/dev/sync-agent-skills.mjs` (and its `--check`), never by multi-target copy. Routing index: [skills](docs/contributing/skills.md). Personal user-scope setup: [agent setup](docs/contributing/agent-setup.md).

## 8. Verification expectations

Before pushing:

```bash
npm run setup:hooks
# Commit: staged lint. Push: static quality + lint + typecheck; tests qualify CD.
```

Run focused local tests for behavior you change.

Full local gate: `npm run verify`. A user-visible change carries before/after evidence on the PR (§5). Auth, crypto, authorization, and transport changes also run the relevant `npm run audit:*` gates and the browser gates their diff reaches ([commands](docs/contributing/commands.md)). Trunk CI only builds the affected graph (required checks: **TypeScript**, **Rust**, **Bundle budgets** — the last is a compatibility reporter, not a budget gate); tests and broad matrices qualify delivery in the nightly/weekly promotion pipeline — contract in [CI and artifact promotion](docs/operators/ci-promotion.md) and [ADR 0215](docs/adr/0215-trunk-builds-only.md), detail in [verification and CI](docs/contributing/verification.md). Agents never dispatch CI on a draft pull request (no `workflow_dispatch`, `gh workflow run`, or empty retrigger commits). Verify through the real interface the change affects; a passing unit test is not evidence a person can use a screen, and a claim without an observed run is unverified.

## 9. Starting, parallelizing, and shipping a task

Give each PR its own `## Rollback` section with a concrete `Action:` and
`Verify:` check. Never rely on another PR or coordinated release for recovery.

Limit each layer to 400 added plus removed lines and 20 files (see CONTRIBUTING.md).
Plan one small, independently mergeable change per PR, touching at most one
package, app or crate. Never coordinate releases to land a PR. Before v1,
make clean breaks without compatibility shims, aliases or dual paths. Split
provider, registry and consumer edits into separate PRs. Register dependent
PRs as a **native GitHub stack** with `gh stack submit`, verify membership,
and keep upper layers in draft. See [shipping](docs/contributing/shipping.md)
for local bases and restacking.

Generic sequence: fetch `origin/main` → isolated worktree → one coherent slice per commit/PR → stacked PRs for dependent slices → required checks green, review threads resolved, up to date with `main` → squash-merge. Commits are signed and verified under the repository's governance in `ops/github/`; use your own configured identity and signing key. Full procedure (worktrees, shared caches, stacked PRs, done criteria, task queue): [shipping](docs/contributing/shipping.md) and [agent routines](docs/contributing/agent-routines.md).
<!-- instructify:formal-auth-verification:start -->
<!-- instructify:meta {"created": false, "owner": "fd19639e4fbc17660cbc8e7c", "separator": "", "sha256": "0b5c06eeaa137704ca2b51936eeeacaf92a3e09b41db1e0ff9ea2c16ea0ecbab"} -->
## Formal authentication and authorization evidence

Scope: . (relative to the project root).

### trace-auth-properties

When: Changing authentication or authorization behavior or its security requirements.
Do: Read docs/security/formal-auth-verification.md and spec/formal/proof-registry.json; record each affected requirement, implementation, formal status, and evidence, and run every suite mapped to the changed implementation.
Verify: Record the actual proof, conformance, drift, and other applicable security-check results.
Boundary: A proof of a model and finite conformance tests do not prove the whole implementation; leave uncovered properties explicitly unproved.
Source: docs/security/formal-auth-verification.md; ADR 0178 and ADR 0036.
<!-- instructify:formal-auth-verification:end -->
