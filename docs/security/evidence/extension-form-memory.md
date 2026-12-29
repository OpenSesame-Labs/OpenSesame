# Remembered sign-in decisions in the browser extension

Review of #3290 at `63ae7c1874d23b1763cbf115109067165bfce600`.
Paths below are relative to `apps/browser-extension/runner`.

| Requirement | Implementation | Evidence and limits |
| --- | --- | --- |
| Restrict decisions to the saved site and matching form | `RunnerVault.formMemory` in `vault.ts` scopes sealed storage by origin. `FormMemory.load` and `choose` in `form-memory.ts` bind observations to the policy, model and profile URLs. | `form-memory.test.ts` changes profiles and fields, reloads the vault and checks inference counts. Collision resistance and site identity are unproved. |
| A remembered choice must still pass the live field and authorization checks | `standardLogin` in `standard.ts` checks available fields and rechecks access before submission. `handoff.ts` reports human steps. The record cannot answer a challenge. | Source review and finite runner tests only. Page changes during execution, concurrent revocation and challenge detection are unproved. |
| Store only confirmed paths and retire failed matches | `verifyStandard` in `verify.ts` requires fresh sign-in and vault confirmation before `finish(true)`. `removeEntry` removes the stored decisions. | Tests cover two variants, selective eviction, malformed input, deletion and the twelve-record bound. Correctness of the site's success signal and durable deletion are unproved. |

## Check results

Extension typecheck passed. The extension test command passed 255 Vitest tests and
21 Node contract tests. The mandatory push gate reported a clean exposure matrix
across 21 surfaces and 717 reviewed sources. The proof registry and mapped
push gate reported no mapped implementation changes. No formal proof,
model conformance or proof drift suite covers this path. None ran for it.
The properties above remain formally unproved.
