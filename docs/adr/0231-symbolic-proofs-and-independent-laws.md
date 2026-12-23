# ADR 0231 — Models are proved symbolically, and their laws must notice faults

- **Status:** Accepted
- **Date:** 2026-12-23
- **Builds on:** [ADR 0178](0178-authorization-checks-are-proofs-the-compiler-can-see.md), [ADR 0214](0214-trunk-ci-artifact-promotion.md)

## Context

The behavior models under `spec/` are TLA+ state machines that TLC checks by
visiting every reachable state. Measured on 2026-12-22, all 30 took one to four
seconds each, mostly JVM start-up, so checking was not slow. It was cheap
because the instances were tiny, and that hid three problems.

1. **The bounds were doing the work.** Two WebAuthn callers are 117,710 states;
   three are 4,721,184 and take a minute. Every caller, tab, generation or
   counter multiplies the space, so the bounds could not be raised to anything a
   deployment would recognize.
2. **Some laws agreed with whatever the model said.** The published vault screen
   was compared with the formula that produced it. When the models were broken on
   purpose, 54 of 65 faults in `VaultPresentation` went unnoticed, including
   opening a vault without its enrolled second step and a `Lock` that left it
   open. `TutorialPause` claimed that no profile name is stored by checking a
   variable that nothing ever set.
3. **Ten models were never run in CI.** The job that says "every finite behavior
   model" covered two directories, and the script for the third listed its models
   by hand and had missed one.

## Decision

1. **A bound that stands for something unbounded is a constant, and is proved
   away.** TLC keeps a small value for readable counterexamples. An inductive
   proof, checked by Apalache and Z3, covers the rest. The invariant sits in the
   TLC model, so there is one transition relation.
2. **A proof carries a fault that refutes it.** A contradiction in the
   assumptions proves everything; the refuted fault rules that out.
3. **A law is a second entry, written from the claim.** `verify:law-strength`
   breaks every model mechanically and counts the faults its laws miss. The count
   is recorded per model and may only fall.
4. **Models are discovered, not listed.** A model without a configuration or a
   ledger entry fails, and transition laws are listed in the ledger like
   invariants.

TLC stays. It gives the shortest path to a failure, checks liveness and
`ENABLED`, and needs no invariant to be invented. Lean stays for authentication
and authorization decisions, where the proof is about a function and not a
transition system.

## Consequences

- Eight models have inductive proofs. Six leave every number in the model
  arbitrary, two of those over a small finite set of keys or attempts, and two
  cover every set of up to six callers or attempts. The table is in the
  [formal verification README](../../spec/formal-verification/README.md#inductive-proofs).
- The prerelease job downloads a second pinned tool (192 MB) and takes about
  three minutes longer. Nothing is added to trunk CI or the hooks.
- The faults that laws missed are classified for the
  [authentication models](../../spec/auth-verification/README.md#faults-the-models-laws-missed)
  (95 of 101 now caught) and the
  [interface models](../../spec/ui-behavior/README.md#faults-the-models-laws-missed)
  (28 of 48). The rest need no law, and neither do the two left in the
  daemon pairing and vault lease models, whose state graphs are unchanged.
- A law is checked against the code before it is added. One drafted for
  `TutorialPause` described behavior the product does not have, and was dropped.
- None of this shows that the code matches a model. That remains the work of the
  replay and property tests and of the source-derived Lean proofs.
