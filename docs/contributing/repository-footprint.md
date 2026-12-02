# Repository footprint

Keep the default branch a small, usable source checkout. Persist maintained
source, required fixtures, current approved evidence and concise findings.
Git history and PR discussions hold prior implementations and reviews.

## Enforced limits

`tools/quality/repository-size-policy.json` limits tracked content to **100 MiB**,
each file to **2 MiB**, and the checkout to **15,400 files**. This includes new
nonignored files and evidence. The file ceiling moved from 15,200 to 15,202 for
static-auth 1.0.8: `jose` 6.2.18 changed the hosted bundle, published bytes
cannot be rewritten, and the new release adds the bundle plus its `.sha384`
sidecar beside the frozen 1.0.7 artifact. It moved from 15,202 to 15,400 for
RUSTSEC-2026-0620: the vendored `crypto_box` 0.9.1 and `async-nats` 0.52.0
sources under `patches/vendor/` lift `curve25519-dalek` to 5.1.0 until upstream
releases accept it. Compress or shorten media and remove superseded content
before adding more. Changes to these limits are explicit policy changes;
do not add a blanket allowlist to get a task through the gate.

The file limit reserves space for the maintained behavior models, model
configurations and regression suites used by the formal-verification workflow.
It remains a bound on the whole checkout, including those sources.

```bash
node scripts/quality/repository-size-gate.mjs
node scripts/dev/sync-agent-skills.mjs --check
```

The commit hook checks the actual Git index. Push, lint and CI checks cover the
working checkout. The gate rejects tracked caches, dependency/build directories,
raw review collections, per-run audit folders and the design artboards whose
source is already maintained. No dependency installation is needed to run it.

## Task output

Use ignored `work/<task>/` for ordinary scratch and private temporary storage
outside the checkout for sensitive scanner output. Reuse stable output slots;
do not append a dated or numbered history after each run. Raw review transcripts,
agent assignments and coverage ledgers remain temporary. Post concise conclusions
on the PR and update maintained findings in place with source/review references.
Clean only this task's scratch and build output after review. Never delete another
task's work, an active app's distribution, or a shared dependency/browser cache.

Approved implementation evidence additionally follows
[the evidence contract](../evidence/README.md). Before/after comparisons are
working material. Required test baselines are reviewed test inputs and live
with their tests, not in a screenshot history directory.

## Agent harnesses and installs

Harness dot folders are never tracked (see [agent setup](agent-setup.md)).
Third-party skills have one canonical local installation under the gitignored
`.agents/skills/`. Identical mirrors in `.claude/skills/` and `.grok/skills/`
use relative links;
intentional harness-specific files remain separate. First-party skills remain
in `skills/`. Install or update the canonical skill once, review it, then run
`node scripts/dev/sync-agent-skills.mjs` and its `--check` mode. The sync command
compares file bytes and executable modes before replacing duplicate paths.
Do not use multi-target copy installations or copy dependency trees to worktrees.

Session startup is lightweight. Dependency bootstrap requires explicit opt-in;
the installer fingerprints manifests, patches and lock/config inputs and reuses
a current install. Reuse npm's store, the shared Cargo target and installed
browsers. Database migration generation, baseline updates and scanner execution
are deliberate task commands, never startup side effects. Do not manually remove
packages from npm's dependency tree to reduce size; use a validated install
configuration when changing native-platform or tool profiles. The pinned npm run configuration selects the current OS, CPU and libc. The existing lockfile lacks
libc metadata; refresh that metadata with the normal registry available before
claiming the old GNU/musl duplication has been removed.

## Generated output and required history

For the five source-based design canvases, edit fragments/styles and regenerate
artboards locally before seeding. Reconcile editor changes back to those inputs;
do not commit generated copies. The five settings-connectivity artboards have
no equivalent generator and remain source inputs. See
[design tooling](../design/tooling.md).

Preserve migration snapshots, lockfiles, published contract artifacts, curated
fuzz regressions and active fixtures that have consumers. Minimize fuzz corpora
only after proving equivalent coverage. Preserve installer assets whose parity
checks require physical copies. Avoid unnecessary report files and duplicate
instructions: link this contract instead of copying it into every routine.

## Retired historical archive

The November 2026 dependency-hardening change removed the 23 files formerly
under `docs/archive/`. Each was already marked as superseded, had no runtime or
test consumer, and remains available in Git history. Live documentation
citations now point to the maintained ADR, validation, or runbook that carries
the binding decision or reconciled finding. The reviewed removal map is:

| Removed files | Reason and maintained replacement |
|---|---|
| `2026-08-07-baseline/{battle-test-critique,host-plane-evidence,identity-plane-evidence,repository-assessment,summary,task-authority-audit}.md` | Point-in-time assessment output; current behavior is maintained by the validation strategy, coverage document and executable gates. |
| `brief-implementation-status.md` | One-shot status snapshot; current implementation status is the code plus ADR implementation lines. |
| `plans/plans/{2026-08-15-git-sealed-store,2026-08-16-tombs-pass-otp-update,2026-08-30-infisical-cert-manager-parity-swarm}.md` | Completed planning notes; ADRs 0037, 0038 and 0066–0072 record the binding decisions. |
| `plans/specs/{2026-08-15-git-sealed-store-design,2026-08-16-tombs-pass-otp-update-design,2026-08-22-file-attachment-storage-implementation}.md` | Superseded design drafts; ADRs 0037, 0038 and 0054 are canonical. |
| `prompts/{2026-08-22-security-program-agent-brief,one-shot-automation-prompt,one-shot-connector-auth-broker-prompt,one-shot-doppler-nats-prompt,one-shot-doppler-parity-prompt,one-shot-passkey-portability-prompt,spa-multi-forge-vault-backup-prompt,vault-key-protection-age-sops-prompt}.md` | Agent assignment inputs, not product guidance; landed behavior and ADRs 0032, 0041, 0042 and 0129 are maintained. |
| `wallet-swarm-coordination.md` | Temporary coordination log; ADR 0123 owns the wallet spending decisions. |
| `README.md` | Index for only the retired files above; empty after their reviewed removal. |

## Retired completed working records

The same stack later retired 25 completed implementation/proposal records after
checking every repository citation and preserving all active contract,
security-audit, validation, and evidence files. Git history retains the source
records. Binding decisions and executable coverage remain at these maintained
locations:

| Removed files | Reason and maintained replacement |
|---|---|
| `docs/proposals/ci-artifact-promotion/{README,artifact-builds,candidate-protocol,migration-map,validation}.md` and `workflows/{candidate-build,ci,dev-nightly,release-weekly}.yml` | Inert proposal drafts superseded by ADRs 0214–0215, the active pinned workflows, and `docs/operators/ci-promotion.md`. |
| `docs/implementation/d7-2-{cross-model,device-key-trust-proposal,device-key-units-agent,pwa-peer-trust-audit,rubber-duck}.md` and `working-notes/2026-10-15-round7.md` | Branch-specific reviews and a temporary agent-run note; ADRs 0186 and 0196 plus the current CLI, peer-trust, and approval regressions carry the accepted behavior. |
| `docs/implementation/{wallet-consent-baseline.md,ceremonies-into-pages/README.md,browser-sessions/acceptance.md}` | Preimplementation or point-in-time records for completed programmes; ADRs 0123, 0140, 0150, and 0196 are canonical and the product tests remain. |
| `docs/implementation/general-authority/{api-surface,openfga-tuple-backfill,repository-baseline}.md` | Completed working documents with no executable consumer; ADR 0120 and the retained ownership, storage, adversarial matrix, completion matrix, contract registry, and local-ledger inventory remain live. |
| `docs/implementation/product-experience/{baseline,contracts}.md` and `{ownership,traceability}.json` | Programme baseline and ownership snapshots whose named journeys have landed; current architecture, ADRs, and executable experience journeys own the behavior. |
The Bitwarden provider also consolidates eight self-generated response files
into two topology bundles (`cloud.json` and `vaultwarden.json`), a net reduction
of six files. The generator still compares every named `prelogin`, `token`,
`sync`, and `config` value at the JSON data boundary, and the real API-route
tests replay each response from the bundles. The reviewed Gitleaks evidence is
rebound to the exact new file hashes and match locations. Together these
changes reduce the tracked checkout by 31 files without reducing test cases,
current documentation, or security evidence.

## Consolidated per-case fixture corpora

The November 2026 file-budget review consolidated three per-case fixture
directories into keyed bundles, a net reduction of 266 tracked files. Each
bundle entry was compared with the original file at the parent commit (256
files, deep JSON/YAML equality; the SOPS YAML sources byte for byte), and every
consumer was moved to the bundle in the same change. Every test case and its
name is kept; the test counts are unchanged. None of these paths is bound by
the exposure matrix, the formal proof registry or the reviewed Gitleaks
evidence. Git history retains the per-case files.

| Removed files | Reason and maintained replacement |
|---|---|
| `packages/contracts/fixtures/transport-security/{valid,invalid}/*.json` (37 + 104) | Shared Rust ↔ zod ↔ os-domain corpus, now `valid.json` and `invalid.json`, each mapping the former file stem to the unchanged `{kind, input, expect}` fixture. `crates/domain/src/transport/corpus_tests.rs` and `packages/contracts/src/__tests__/transport-security-corpus.test.ts` read the bundles and still enforce the valid/invalid split and kind coverage; ADR 0132's evidence table points at the bundles. |
| `packages/contracts/src/duress/testdata/scenarios/*.{json,yaml}` (13 + 13) | Scenario policies, now `scenarios.json` and `scenarios.yaml` keyed by scenario id. `fixtures.test.ts` compiles every JSON scenario, builds the import preview from the YAML bundle, and now also asserts that each YAML scenario equals its JSON twin. |
| `packages/contracts/src/duress/testdata/invalid/*.json` (15) and `invalid/*.yaml` (16) | The JSON files were generated copies of `INVALID_FIXTURES`; they are now the single generated `invalid.json` keyed by error code, compared on every run and rewritten by `UPDATE_DURESS_FIXTURES=1`. The YAML files had no consumer, duplicated the JSON documents, and two had drifted (`unsupported_factor.yaml` named a retired error code; `contradictory_actions-canary-removal.yaml` only renamed `contradictory_actions`). Every error code remains covered by `INVALID_FIXTURES`. |
| `packages/app-core/src/lib/sops/fixtures/tree/*.{yaml,tree.json}` (37 + 37) | YAML loader conformance pairs, now `fixtures/tree.json` mapping each case name to its verbatim YAML source and the upstream loader's `documents` or `error`. `yaml-parse.test.ts` runs all 37 cases and the emit round trip; `apps/pages/scripts/sops-fixtures.mjs` reads the `comments` source from the bundle. |
