# OpenSSF Scorecard maintenance

The [public result](https://api.scorecard.dev/projects/github.com/OpenSesame-Labs/OpenSesame)
dated 2026-10-26 reports 5.5/10 for commit
`aad2c85b4b567fd632d0e409d53d17bb66e8fba4`. It is a snapshot, not a scan of
the working checkout. Merge fixes and wait for a subsequent public result before
claiming a higher score.

## Dependency findings

`npm run audit:osv` scans every tracked Cargo, npm run and npm lockfile, including
`.deepsec/package-lock.json` and
`tests/fuzz/cargo/Cargo.lock`, and the TURN module's `go.mod`.
Untracked dependency caches and private reports are excluded. Scanner errors,
missing reports and every reported advisory fail the gate; no new exceptions
were added.

The root npm and isolated DeepSec locks already contain the fixes for the
reported body-parser, fast-uri, ip-address, Undici, Zod, MSAL and Vitest
advisories. The root Rust lock already contains Wasmtime 36.0.19, Tokio
1.53.3, ctutils 0.4.5, crypto-bigint 0.7.9 and webpki-roots 1.0.10.

The independent fuzz lock needed regeneration against the current manifests,
including their existing pinned age Git revision and RustCrypto dependency
generation. Its certificate/runtime fixes are:

| Package | Previous | Updated | Advisory |
| --- | --- | --- | --- |
| tokio | 1.53.1 | 1.53.3 | RUSTSEC-2026-0386 |
| rustls-webpki | 0.103.14 | 0.103.16 | RUSTSEC-2026-0382 |
| webpki-roots | 1.0.9 | 1.0.10 | RUSTSEC-2026-0381 |
| webpki-root-certs | 1.0.9 | 1.0.10 | RUSTSEC-2026-0383 |

The follow-up removes the two remaining advisory implementations:

- [RUSTSEC-2026-0374](https://osv.dev/RUSTSEC-2026-0374): both Cargo locks
  remove `basic-toml`. Immutable upstream fixes in Askama
  `3863808cf594054f7644979ed92caaafc878f378` and i18n-config
  `2ce7b1dfe9a8cc224288bf50cbc2a67a6de863c4` migrate their consumers to
  maintained TOML parsers. Parser compatibility, existing age encryption
  paths and byte-identical UniFFI binding generation are verified.
- [RUSTSEC-2026-0620](https://osv.dev/RUSTSEC-2026-0620) (2026-12-22): both Cargo
  locks resolve only `curve25519-dalek` 5.1.0. `crypto_box`, which has no release
  on a fixed version, is gone: `crates/xkeys` builds the NaCl box on
  `x25519-dalek` 3 and `crypto_secretbox`, with byte-identical known answers.
  OpenSesame's crates use the `nkeys` 0.6.0 release; `async-nats` 0.53 keeps its
  0.4 requirement through upstream `nkeys` revision
  `f620d94efc201876d118868eecea1cfe9796343c`, its last 0.4.5 manifest on
  `ed25519-dalek` 3. Scanners match a Git source by name and version only where
  they support it, so remove that pin once async-nats accepts a newer release.
- [GO-2026-5932](https://osv.dev/GO-2026-5932): TURN retains only the
  unchanged upstream cryptobyte and ChaCha20-Poly1305 packages it needs,
  their dependencies, tests, vectors, licenses and architecture implementations.
  Unsupported OpenPGP source is physically absent. The subset keeps the real
  upstream module identity and exact version/commit/checksum provenance;
  it is explicitly maintained here rather than represented as an upstream
  separate release.

**OSV omits local Go replacements.** Its clean result alone is insufficient.
The same gate first checks every retained source byte against checksum-verified
upstream, rejects omitted/extra/symlinked files and missing package coverage,
runs upstream optimized/generic crypto tests, and runs pinned govulncheck against
a temporary real TURN module with its upstream dependency restored. Package-level
analysis covers all functions in the imported packages. The restored full module
still reports a module-only OpenPGP advisory, while reporting zero affected
imported packages; the delivered subset contains no OpenPGP. There is no advisory
ignore or VEX exception. See [source maintenance](../../scripts/test/live-turn/README.md).

That expanded audit discovered an additional standard-library advisory,
[GO-2026-6809](https://osv.dev/GO-2026-6809), fixed by requiring Go 1.26.10, and later
[GO-2026-6859](https://osv.dev/GO-2026-6859), fixed by requiring Go 1.26.11.
On 2026-12-22 it reported GO-2026-7037, GO-2026-7039, GO-2026-7049, GO-2026-7051
and GO-2026-7052, fixed by requiring Go 1.26.12.
The integrated OSV and companion package audit pass on the prepared stack.
This does not claim that all original findings were newly fixed by this change;
many dependency versions were already patched on the checked-out main commit.

## Signed releases

The public result says **no releases found**. The candidate builder creates
signed provenance binding the selected application source, controller and payload
inventory. Promotion retains the verified original builder bundle as
`build-provenance.sigstore.json`; it signs release qualification separately
without claiming a new build. The retired tag builder cannot independently
publish or replace those signatures. See [release verification](../operators/release-kit.md).
Run the normal reviewed release process when a release is ready. A workflow
edit or a dry run cannot change a check that examines published releases.

## OpenSSF Best Practices badge

This check reads the project's assessment at
[bestpractices.dev](https://www.bestpractices.dev/), rather than inferring
compliance from repository files. A maintainer must register the repository
and complete the [passing criteria](https://www.bestpractices.dev/en/criteria/0)
with truthful answers and evidence. Useful starting evidence is:

| Assessment area | Repository evidence |
| --- | --- |
| Project and contribution process | [README](../../README.md), [CONTRIBUTING](../../CONTRIBUTING.md), [license](../../LICENSE) |
| Vulnerability reporting and response | [Security policy](../../SECURITY.md) with a direct private-report link and response timelines |
| Security design and analysis | [Security index](README.md), threat models, audit history and scanner gates |
| Build, testing and release integrity | [Contributor verification](../../AGENTS.md#8-verification-expectations), pinned workflows and [release guide](../operators/release-kit.md) |

The existing assessment is
[project 15954](https://www.bestpractices.dev/projects/15954) (93% of
Passing on 2026-11-09), but it is registered against the pre-transfer
repository URL, so the public Scorecard lookup for this repository finds
nothing and scores 0. Updating the project's `repo_url`/`homepage_url`
and finishing the remaining Passing criteria is tracked in
[the badge answer preparation](../contributing/best-practices-badge.md).
No passing certification is asserted until bestpractices.dev reports it.

## Other low checks

| Check | Remediation or remaining constraint |
| --- | --- |
| Token-Permissions | Remove unused issue-write permissions from scheduled scans. Keep the release publishing job's required contents-write permission scoped to that job. |
| Pinned-Dependencies | Pin public Rust, Debian, Node and OSS-Fuzz images by verified digest; replace mutable Grok/Cursor installers with versioned SHA-256 checked artifacts and lock Kimi's npm dependency inventory. Container builds install npm packages only through `npm ci` from a lockfile (the control-plane image's `tsx` is a locked production dependency of `@opensesame/control-plane`), and every `cargo install` names an exact `--version` with `--locked`. OSS Verify's base is supplied by its external local-builder framework, not a public registry tag to which a fabricated digest can be attached. |
| Security-Policy | Add the direct private-report URL. GitHub confirms private vulnerability reporting is enabled. |
| Code-Review | GitHub accepted a real Copilot review request. It does not create a second human maintainer or guarantee an approving review. Do not manufacture review records to change the score. |
| Branch-Protection | The checked-in policy (`ops/github/default-branch.json`) requires two approving reviews, code-owner review, last-push approval, stale-review dismissal, resolved threads, and the squash merge queue, alongside signatures and force-push/deletion protection. Strict up-to-date status checks stay off: the merge queue rebuilds each entry against `main` (`docs/contributing/merge-queue.md`). The only bypass actor is the repository admin, and only in pull-request mode, so a stolen admin credential cannot push directly to the default branch. Dependabot has no ruleset bypass; its updates are ordinary pull requests. The release environment remains separate, with owner review and no admin bypass. |
| Binary-Artifacts | No checked-in binaries. The Gradle wrapper jar was replaced by a text launcher (`gradlew`) that requires Gradle 8.13 on `PATH` and delegates to the Android project; CI already invokes `gradle` directly. A governance test asserts the wrapper jar stays absent. |
| Maintained / Contributors | Project age and independent contributor diversity require real time and contributions; do not create artificial activity or identities for the score. |

The separate native WASM compiler also required Go 1.27.3 for the new
crypto/x509 distrust advisory (GO-2026-6809). Auditing its actual compiled WASM
package graph found affected SSH imports as well (GO-2026-6303,
GO-2026-6354 and GO-2026-6355); verified composition pins update the maintained
crypto, network, text and required transitive modules.
The upstream source archive remains immutable. The OSV gate inventories the
compiler's Go standard library through a generated CycloneDX component and
requires a companion audit of the exact composed native package graph. That
package analysis excludes unimported upstream tools and OpenPGP, without
advisory exceptions or pretending the whole upstream module is advisory-free.
On 2026-12-22 the same audit required Tailscale's Go 1.27.5 build, which fixes
GO-2026-7038 in `encoding/json` and the native counterparts of the TURN
advisories above, plus `golang.org/x/net` v0.64.0 because the compiled graph
imports `idna` (GO-2026-7051). The compiler's review is recorded in
`tools/pwa-tailscale-native-http/source.json`.
Native audits retire invocation-owned compiler, source and build caches after
confirmed child-group shutdown, preserving receipts, package graphs and
diagnostics. An abrupt driver death with uncertain nested state fails closed
and retains its unique scratch directory for inspection. Shared verified
archives and other audit invocations remain untouched.

The three app-core unit failures found during broad verification were stale
expectations: native identity now reserves its popup before network work, all
native identity modes refuse the legacy OAuth path, and an image response
rejected before text streaming takes custody remains untouched for its owner.
Updated tests preserve those security properties and explicitly check that no
body reader is acquired or cancelled before the owner performs cleanup.

