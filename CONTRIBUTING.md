# Contributing to OpenSesame

**Standing rule (ADR 0235)** — Vault sealing requires a passkey (WebAuthn PRF). Never seal a vault with a password, PIN or other fallback. Fail closed on cancellation or missing support. Preserve password items, generation, import, autofill, recovery and existing vault unlock.

Thanks for helping. This page is the checklist; the reasoning behind each item
is in [docs/contributing](docs/contributing/README.md), and the rules that gate
a merge are in [`AGENTS.md`](AGENTS.md) — read §5 before your first change.

## Set up

Node 24+, npm run 9 via npm, the Rust toolchain pinned by `rust-toolchain.toml`.

```bash

npm install
npm run setup:hooks      # git uses .githooks/: lint, quality, types, Clippy, gitleaks
```

[Getting started](docs/getting-started/README.md) covers running each plane;
the [repository tour](docs/getting-started/repository-tour.md) covers where
code goes.

**Cursor Cloud Agents** use the repo-managed environment in `.cursor/` (see
[`AGENTS.md`](AGENTS.md) — Cursor Cloud specific instructions).

## Report bugs

File bugs in [GitHub Issues](https://github.com/OpenSesame-Labs/OpenSesame/issues).
Never file a public issue carrying exploit details, tokens or claim secrets —
vulnerabilities go through [SECURITY.md](SECURITY.md) private reporting instead.

## Standards and tests

- Import another workspace through its package name and declared `exports`.
  This applies to tests, re-exports and type imports too. When a new entry
  point is necessary, land it in the owning package first. Never expose
  internals through a compatibility alias. Pre-commit and TypeScript PR CI
  check changed JS and TS files. To inspect all committed files run
  `node scripts/quality/workspace-api-gate.mjs --audit`.

- Coding standards are enforced by tooling, not convention: Biome (lint +
  format) and the anti-slop Oxlint preset on TypeScript, rustfmt and Clippy on
  Rust (the hooks run them; `npm run lint`, `npm run audit:clippy`).
- New functionality includes automated tests that fail without it, beside the
  existing suites for the plane it touches.
- Test commands: `npm test` (every TypeScript workspace), `npm run test:integration`, and `cargo test --workspace --all-targets` for
  Rust.

## Before you push

```bash
sh .githooks/pre-push   # also runs automatically on git push
```

The default pre-push hook runs changed-file lint, generated-artifact freshness,
anti-slop, static quality gates and typechecking, plus Clippy when Rust or its
configuration changed. Tests qualify delivery to environments; trunk CI builds
the affected dependency graph. Run focused tests locally while developing as
needed. `OPENSESAME_PREPUSH=full git push` explicitly opts into `npm run verify`,
including tests and the battle test (`OPENSESAME_PREPUSH=off|fast|full`).

Browser gates run against a fresh Pages build during delivery qualification.
To exercise a changed boot, sign-in, shell, control, keyboard or touch path
locally: `npm run verify:<keyboard|mobile|static|auth|local-iam>`. -w @opensesame/pages

## Your pull request

Include a **Rollback** section in each PR body. Give one concrete action
that restores service independently and an observable check. For example,

```markdown
## Rollback
Action: Revert this PR and redeploy the Pages bundle from the previous build.
Verify: Open the guest vault and confirm the home screen loads without errors.
```

Reviewers must reject plans requiring another package release, a compatibility
shim, or an untested assumption about persistent state. CI checks the two
fields on opening, editing and updating a ready PR.

Keep each PR within **400 added plus deleted lines and 20 files**. At 300
lines or 16 files the hook lists the largest changes. Root npm and Cargo
lockfiles and binary files count toward the file limit only. A move counts
as deletion and addition. Check the full branch with
`node scripts/quality/pr-scope-gate.mjs --push-refs </dev/null`. Split by
independently reversible behavior so each layer has its own rollback plan.

**One purpose, at most one package.** Each PR must build and merge on its own
without coordinating another package release. Keep its tests and necessary
lockfile or documentation edits together. Split unrelated cleanup, other
apps, crates, consumers and registry entries into their own PRs. Repository
maintenance can touch zero packages. Before v1, make breaking changes
directly. [No legacy support before v1](AGENTS.md#no-legacy-support-before-v1)
applies to code, tests, fixtures and documentation. Remove retired behavior
from the flow you change. Replace stale tests with current journeys. Reject
shims, legacy aliases, dual behavior and fixtures that revive old contracts.

Use a [native GitHub PR stack](docs/contributing/shipping.md#incremental-commits-and-stacked-pull-requests)
for dependent slices. Submit with `gh stack submit` and check the stack in
GitHub. Only the bottom PR is ready for review. The commit hook checks staged
paths, the push hook checks each branch even in `off` mode, and CI checks the
PR against its actual base. Reviewers also check that shared files do not
hide a second release and that every change serves the stated purpose.

- **Commits carry a GitHub-verified signature** (`git commit -S` with a signing
  key registered on your GitHub account, or commits GitHub itself creates). The
  default-branch ruleset enforces this independently of build CI.
- **A user-visible change carries before/after evidence** from two real
  builds for PR review ([how](skills/visual-evidence/SKILL.md)). Keep comparisons,
  raw recordings and drafts in ignored `work/evidence/` or temp storage. Persist
  only approved current-state evidence under
  `docs/evidence/<feature>/<project>/<platform>/` (lowercase kebab-case), replacing
  the affected slot and deleting superseded files. Record source and approval
  provenance. Use commit-SHA links for history; do not carry historical media
  forward into `main`. See the [persistence contract](docs/evidence/README.md).
- **A consequential decision gets an ADR** in `docs/adr/`, then
  `npm run docs:index`.
- **A new user-facing capability gets a `packages/capability-registry` entry**
  mapping it to every agent surface, or an ADR-cited exclusion.
- **Ratchets only tighten.** If `npm run quality` says something improved, commit
  the updated baseline; never raise a recorded number.

Merges are squash-only, with review threads resolved, through GitHub's merge
queue on `main`. See [merge queue](docs/contributing/merge-queue.md).

## After merge

`main` integrates continuously; publication follows the scheduled candidate
pipeline. Nightly at **00:17 America/Chicago**, `dev-nightly.yml` builds/reuses an
immutable successful-main candidate and qualifies its source and packaged bytes.
Thursday at **04:17 America/Chicago**, `release-weekly.yml` qualifies one fixed
candidate through full prerelease, mutation and security gates, then promotes the
same Pages/native files. Main continues moving while a release runs.

Use the same controllers' manual dispatch on `main` for an urgent release; it
runs the same gates. An old publisher or direct version-tag push cannot publish
around them. The required PR check names remain TypeScript, Rust and Bundle
budgets, with affected build scope. Bundle budgets is a compatibility check name;
bundle measurement and browser tests run during delivery qualification.
See [CI and promotion](docs/operators/ci-promotion.md)
for versions, receipts, failure recovery and environment configuration.

Publication is complete only after the stored Pages payload is deployed, its
source/HTML/runtime marker is verified over HTTPS, and the immutable native
release assets and qualification evidence are published. Check the served marker:

```bash
node scripts/release/pages-release.mjs verify https://opensesame-labs.github.io/OpenSesame/ <candidate-source-sha>
```

## Ground rules

- `@opensesame/os-domain` imports no Better Auth, oidc-provider, Hono, Drizzle
  or React.
- Prefer a mature library to protocol code of our own
  ([ADR 0008](docs/adr/0008-better-auth-oidc-provider.md)).
- The Identity and Host APIs stay separate
  ([ADR 0017](docs/adr/0017-host-client-product-topology.md)).
- No agent-facing API returns a secret
  ([ADR 0005](docs/adr/0005-authority-handle-connectionref.md)).
- Never remove the guest road from sign-in or unlock (`AGENTS.md` §5).
- Configuration follows [`.env.schema`](.env.schema). Never commit a live
  secret; development keys and peppers are generated outside git.
- No `sudo`.

## AI-assisted contributions

This project is built with coding agents under human direction and review.
Disclose significant AI-generated content in the pull request. When an agent
makes a commit, name the tool and model in the commit message or in the pull
request provenance.

Keep changes within the [repository footprint policy](docs/contributing/repository-footprint.md). Run `node scripts/quality/repository-size-gate.mjs`; do not commit raw reviews, scanner run histories, caches or reproducible task output.
