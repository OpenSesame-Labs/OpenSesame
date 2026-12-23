# scripts/release

Release and merge-gate tooling run from a terminal or CI.

| File | Role |
|------|------|
| `check-pr-signatures.mjs` | Fails a PR whose commits are not GitHub-verified (`scripts/lib/pr-signatures.mjs`) |
| `check-pr-grok-commits.mjs` | Fails a PR whose introduced commits lack verification or recognised agent attribution (`scripts/lib/pr-agent-attribution.mjs`) |
| `land-signed-stack.mjs` | Replays a local branch stack as GitHub-verified commits |
| `candidate.mjs`, `lib/candidate-*.mjs` | Select and admit immutable candidates; verify source, provenance, qualification receipts and existing publication |
| `admit-candidate-source.mjs` | Admit a qualification workflow's `source_sha` before any checkout: a full commit already on the default branch ([Actions security](../../docs/security/actions-security.md#candidate-checkouts)) |
| `artifact-transfer.mjs`, `archive-safe.py` | Verify immutable artifact identity and downloaded bytes before safe extraction |
| `build-manifest.py`, `collect-build.mjs`, `provenance.mjs` | Assemble the complete candidate and bind its payloads to the selected source and original build |
| `sbom.mjs` | CycloneDX inventory of every package the selected snapshot's `package-lock.json` and `Cargo.lock` pin, read by exact commit and signed against the candidate's artifact digests ([release kit](../../docs/operators/release-kit.md#dependency-inventory)) |
| `deep-tools.sh`, `deep-check.sh` | Pinned weekly mutation/security tooling and required suites; missing or incomplete evidence fails |
| `stage-release.mjs`, `publish-release.mjs`, `publish-assets.mjs`, `verify-site.mjs` | Stage exact assets, publish the qualified release and verify every served Pages file |
| `credential-expiry.mjs` | Requires the release credential and reports when it expires; fails when GitHub refuses it as expired or revoked; warns, without failing the release, when it never expires, expires soon or outlives the rotation period ([stored publication credentials](../../docs/operators/publishing.md#stored-publication-credentials)) |
| `deploy-pages.sh`, `pages-release.mjs` | Retired local publisher and the build-time Pages release marker; publication now belongs to `release-weekly.yml` |
| `pin-connect-services.mjs`, `pin-marketplace.mjs` | Pin generated service and marketplace digests |
| `kit-archive.sh` | The native kit's reproducible archives, built once by `candidate-build.yml` and promoted unchanged ([release kit](../../docs/operators/release-kit.md)) |
| `publish-packages.mjs` | Preserved shell-free npm helper: validates exact workspace names from `NPM_PACKAGES`; no active publisher calls it until npm artifacts join candidate qualification |
| `tag-check.sh` | Offline tag/version/ancestry checks; the active publisher independently enforces the selected source and stable version before writes ([release kit](../../docs/operators/release-kit.md)) |

See [CI and artifact promotion](../../docs/operators/ci-promotion.md) for the
nightly and weekly controllers, artifact inventory, evidence and recovery.
`POLICY.producers` includes continuation parents such as `release-weekly.yml`.
The parent only freezes a selection. Its `*-qualify.yml` continuation
(`POLICY.continuations`) runs the checks, issues every receipt and calls the
publisher, so receipts and release callers are matched against that name.

## land-signed-stack

Most stacks do not need this tool: a commit signed with a key registered to a
GitHub account is already verified and merges from its own branch
([shipping](../../docs/contributing/shipping.md)). It is for a stack whose
commits GitHub shows as unverified, or that claim Grok without Grok Build
proof in the message. Anyone with a working `gh` login replays such a stack
with one command:

```bash
# Dry run (default): prints branches, commits, files and bytes; calls nothing.
node scripts/release/land-signed-stack.mjs \
  --repo OWNER/REPO --base main --branches b1,b2,b3

# Create b1-signed, b2-signed, b3-signed and replay every commit.
node scripts/release/land-signed-stack.mjs \
  --repo OWNER/REPO --base main --branches b1,b2,b3 --apply
```

With `--apply` each `<branch><suffix>` (default `-signed`) is created through
the REST refs API at the previous branch's new head, the first at the remote
head of `--base` (which must equal the local `--base`). Every commit is then
replayed with `expectedHeadOid` threaded from the previous mutation, and the
verification state, tree, and recognised agent attribution of each created
commit is printed. The exit status is non-zero if any is unverified, differs
from the local tree, or lacks recognised attribution. Grok Build replays append
`Co-authored-by: Grok <noreply@x.ai>` because `createCommitOnBranch` cannot
set the author; other agents keep their real author identity.
It never force-pushes unless you pass `--reset-signed` (rewinds an existing
`*-signed` ref to `--base` before replay). It does not delete a branch or merge.
Open the PRs from the
`-signed` branches, then delete the source branches: nothing else removes
them, and a stack left behind this way is a branch per slice that never goes
away.

The mutation cannot express symlinks, submodules, executable-bit changes or
merge commits; the planner refuses them by name before anything is sent.
Planning lives in `scripts/lib/signed-replay.mjs` (pure, tested against a
throwaway repository in `signed-replay.test.mjs`).

Status: tested offline only (plan, payloads, refusals, dry run). The live
GitHub calls have not been exercised yet.

## Deferred registry publication

The legacy generic npm and container workflow entry points are retired,
manual-only failures. npm CD workflows now prove packages locally without
publishing. The weekly candidate publishes Pages and Linux kits; it does not
invoke `publish-packages.mjs` or publish an OCI image. The shell-free npm helper
remains available for future work, but is not a qualified publisher. Reenabling
registry publication requires an explicit
immutable artifact inventory, qualification, provenance and promotion contract.
Calling the preserved helper directly is not a qualified release path.

Before reenabling container publication, preserve the upstream credential
boundary: use `GHCR_PUBLISH_TOKEN` only from the `container-release` environment,
configure that environment for branch `main` and release tags `v*`, and remove
this source repository's automatic Actions token write access to the official
package. An editable workflow cannot enforce the package ACL by itself. These
external controls are prerequisites for a future publisher; configuring them
does not activate the retired workflow or add OCI artifacts to this pipeline.
