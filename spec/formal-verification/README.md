# Formal verification: evidence and open obligations

This directory records narrowly scoped behavioral claims and their evidence. It
is a starting point for a larger verification program, not a certification of
OpenSesame, its authentication protocols, or every feature. A state machine
can span several files, and one file can contain many different behaviors.
Listing a file in the ledger does not prove the file as a whole.

```sh
npm run verify:formal-inventory
node scripts/formal/inventory.mjs --json > /tmp/opensesame-formal-inventory.json
node scripts/formal/inventory.mjs --check
node --test scripts/formal/ledger.test.mjs
```

The inventory enumerates selected source languages in the application,
package, crate, marketplace, and tool trees. It marks simple textual leads for
state, UI events, and auth-related paths and links files to ledger entries. It
does **not** discover every implicit state machine: state can be distributed,
hidden behind libraries, expressed in other languages, or omitted by the
heuristics. It excludes test and fixture paths. Use the JSON list to organize
human review, including files with no signals; do not interpret the counts as
proof coverage. The ledger check rejects missing evidence and unregistered UI
or authentication model configurations, but cannot judge whether the claims are
sufficient or whether the tests actually refine a model.

## Three checks on the TLA+ models

[ADR 0231](../../docs/adr/0231-symbolic-proofs-and-independent-laws.md) says why
there are three. All run in the prerelease behavior-verification job.

| Command | Needs | Answers |
| --- | --- | --- |
| `npm run verify:formal-tlc-four` (this directory) and `npm run verify:behavior-models -w @opensesame/pages` | `TLA2TOOLS_JAR` | Does the model obey its laws in every state of a small instance? |
| `npm run verify:formal-symbolic` | `APALACHE_JAR` | Do the laws still hold when the instance is not small? See [inductive proofs](#inductive-proofs). |
| `npm run verify:law-strength` | `TLA2TOOLS_JAR` | Would the laws notice if the model were wrong? |

`verify:law-strength` breaks each model in many small ways (drops a guard, flips
a Boolean update, fixes a branch) and counts the faults that no law notices.
[`model-checks.json`](model-checks.json) records the count per model and it may
only fall. A mutant that TLC cannot evaluate is not counted, because no law caught
it. Name a model to list its survivors. A survivor is a question, not
always a defect: some faults change nothing reachable. The count says nothing
about whether the model matches the code.

Two kinds of law are easy to get wrong:

- `[][Action => effect']_vars` does not notice an action that does nothing,
  because a step that changes nothing always satisfies it. State that a step
  must be possible with `ENABLED (Action /\ effect')`.
- A law over a variable that only the law reads holds whatever the model does.

## Inductive proofs

TLC visits every state of a small instance. `IndInv`, at the end of the models
below, proves the same laws without visiting states:
[Apalache](https://apalache-mc.org) turns the model into constraints and Z3
decides them. Both tools read one `Next`, so there is no second model to drift.

| Model | Arbitrary | Still finite |
| --- | --- | --- |
| `OpenVaultLease` | tabs, stale releases, generations | one tomb |
| `PwaShellReady` | composition generations | one vault |
| `ReleasePromotion` | published candidates | |
| `RovingTabs` | number of tabs | |
| `SamlReplayCustody` | clock, expiries, capacity | six keys |
| `PasskeyCredentialRace` | replacements, signature counters | up to four attempts |
| `WebAuthnChallenge` | | every set of up to six callers |
| `VaultInteraction` | | every set of up to six attempts |

A set of callers has to be finite for Apalache. Those rows are larger instances,
not proofs for any number of callers.

### Run

Install Java 17 or later, download the
[Apalache 0.63.0 release](https://github.com/apalache-mc/apalache/releases/tag/v0.63.0)
and point at the jar inside it. The runner checks its SHA-256.

```sh
APALACHE_JAR=/path/to/apalache/lib/apalache.jar npm run verify:formal-symbolic
```

### What is checked

1. **base**: `Init => IndInv`.
2. **step**: from *any* state that satisfies `IndInv`, reachable or not, `Next`
   leads to a state that satisfies it, and every invariant in the model's `.cfg`
   and every formula in `steps` of [`model-checks.json`](model-checks.json) holds.
3. **fault**: the step is refuted once the model is broken as `fault` says. This
   also shows that `ConstInit` and `IndInv` do not contradict each other; if they
   did, base and step would pass and prove nothing.

`PROPERTIES` in a `.cfg` are left to TLC. To have a transition law proved here
too, write its formula as a separate `<Law>Step` operator and list it in `steps`.

### Add a proof

Make the bound a `CONSTANT`, give constants and variables `\* @type:` comments,
and keep the small values in the `.cfg` for TLC. If the step fails, read the
counterexample first: either the law is false, or `IndInv` admits a state that
cannot be reached and needs one more fact about why. Those facts are the useful
part of the proof, so say each in a comment.

These are proofs about the models. That the code behaves like the model is
argued by the replay and property tests in the [ledger](ledger.json).

## How to add a behavior

1. Identify the real entry points, transitions, persistent state, dependencies,
   error and cancellation paths, and authority boundaries. Record the intended
   behavior and what is not included in the claim.
2. Model finite transition systems in TLA+ and check safety, liveness where
   appropriate, invalid actions, and the assumptions under which they hold.
   State bounds and fairness assumptions belong with the model. Write each law
   from the claim, not from the action that satisfies it, then run
   `npm run verify:law-strength -- <Model>` and answer the survivors. If a bound
   stands for something unbounded in the product, make it a `CONSTANT` and add
   an inductive proof.
3. Exercise the production behavior separately with generated sequences and
   independent oracles. Test real browser and keyboard interactions when the
   claim concerns the UI, and record seeds or traces for reproduction.
4. Add implementation paths, model/config, tests, exact checked properties, and
   limits to `ledger.json`; run its structural check and the relevant runners.
   A new TLA+ configuration under `spec/ui-behavior` or
   `spec/auth-verification` must have a ledger entry.

## Authentication assurance

For an authentication standard, identify the exact standard, version and
normative requirements, and model attacker-controlled inputs, time, replay,
errors, concurrent sessions, key custody and external dependencies as relevant.
Prove the desired properties with stated assumptions, and establish how the
actual implementation refines the proved specification. A handwritten Lean
model paired with tests against TypeScript provides useful evidence, but it
does **not** prove that TypeScript refines Lean. A proof of a decision predicate
also does not prove protocol conformance, cryptographic primitives, browser URL
parsing, persistence, or third-party identity providers.

Closing that implementation gap requires an independently justified bridge,
such as verified extraction of a proved kernel into production or a verified
semantics/refinement proof for the implementation language. Protocol libraries
and the transport and cryptographic assumptions need their own evidence.
Never report a model theorem as a proof of the entire implementation or of an
authentication standard. Reject `sorry`, admitted obligations, unreviewed
axioms, skipped tools, and proof scripts that do not run in the checked build.

Priority review areas include identity and federation transactions, session
creation and revocation, passkey ceremonies, agent and host authorization,
capability consent, vault unlock/lock races, connector lifecycles, and UI
navigation. This list is a starting queue, not an exhaustive inventory.
The [authentication](../auth-verification/state-machines.md) and
[UI](../ui-behavior/state-machines.md) catalogs name concrete entry points,
candidate invariants, existing evidence and open obligations.

The model and browser runners and their exact assumptions are described in
[UI behavior](../ui-behavior/README.md). Production SDK actions must continue
to respect the application's existing consent and authorization boundaries.
