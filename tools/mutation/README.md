# tools/mutation

The Stryker configurations behind the TypeScript half of `npm run test:mutation`,
and the Vitest configs Stryker drives. Each Stryker config names a small
`mutate` list of files where a surviving mutant means a security decision
stopped being made and nothing noticed. The break threshold is 100: one
surviving mutant fails the run.

## Where it fits

- **Read by:** `npm run test:mutation:ts`, `npm run test:mutation:duress` (root
  [`package.json`](../../package.json)). `npm run test:mutation` runs
  `test:mutation:ts` and then the Rust half (cargo-mutants, configured inline in
  `package.json`, not here): `test:mutation:rust`, and `test:mutation:rust-storage`
  and `test:mutation:rust-gateway` for the two crates slow enough to need a
  release job each. The gateway one runs only the issuer tests. Rust runs drop
  the shared `CARGO_TARGET_DIR` that `mise.toml` sets: its parallel workers
  would otherwise overwrite, and then test, each other's builds.
- Not part of `npm run verify` or the fast PR gate. The weekly release pipeline
  requires all five scoped suites after prerelease; they can also run locally.
- Reports land in `artifacts/mutation/`, which is gitignored.

## Files

| File | What it is |
|---|---|
| `stryker.config.json` | The main slice: redaction and agent-payload fences, URL trust boundaries, guest auth, notices and certificates, the audit chain, identity linking, provisional policy, the agent-auth pages, SIOP issuer and validity, capability-composition closure and withdrawal, the unlock duress gates, Pages keymap and tree motion. Runs related tests only (`vitest.related: true`). Report: `artifacts/mutation/typescript.json`. |
| `vitest.mutation.config.ts` | The Vitest config the main slice runs under. Each package that owns a mutated file is a project with its own config, so its environment, aliases and setup are the ones its own `npm test` uses. The three largest (Identity API, `app-core`, Pages) load only the suites that hold their mutated files. Add a file to `mutate` and its suites here together; never use Stryker's `testFiles`, which stops it from killing mutants in module-level code. |
| `stryker.duress.config.json` | The three duress-unlock modules in `packages/app-core/src/screens/unlock/`, against a fixed test set (`related: false`). Report: `artifacts/mutation/duress-unlock.json`. |
| `vitest.duress-mutation.config.ts` | That fixed test set: five duress red-team suites in `packages/app-core/src/lib/duress/redteam/` (`unlock-gates`, `unlock-continue`, `unlock-duress.behavior`, `unlock-duress.pact`, `unlock-uv-prf.bridge`) and `apps/pages/src/lib/duress/redteam/gaps.honest.test.ts`. |

## Develop

```bash
npm run test:mutation:ts                 # the main slice
npm run test:mutation:duress             # the duress-unlock slice alone
npm run test:mutation                    # TypeScript, then cargo-mutants
```

Adding a file to a `mutate` list is a claim that it is covered. Run the gate in
the same change and record the figure in
[`docs/validation/test-coverage.md`](../../docs/validation/test-coverage.md);
an entry whose gate has not run reads as covered while measuring nothing. A
file whose tests cannot run under the `node` environment here will report
uncovered mutants rather than real ones. Paths in the configs are
repository-relative because the Vitest configs set `root` to the repository
root.

## Related

- [`docs/validation/test-coverage.md`](../../docs/validation/test-coverage.md) — what belongs in the slice, measured scores, and what was deliberately left out
- [`docs/validation/test-strategy.md`](../../docs/validation/test-strategy.md) — where mutation sits in the test pyramid
