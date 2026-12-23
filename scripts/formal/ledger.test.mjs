import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, it } from "node:test";
import { compare, lowered, mutants } from "./law-strength.mjs";
import { validateLedger } from "./ledger.mjs";
import {
  applyFault,
  checksFor,
  judge,
  pairProofs,
  provableModels,
} from "./symbolic.mjs";
import { subsystemModels, verdict } from "./tlc.mjs";

const roots = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "formal-ledger-test-"));
  roots.push(root);
  mkdirSync(join(root, "spec/ui-behavior"), { recursive: true });
  writeFileSync(join(root, "implementation.ts"), "export const value = 1;\n");
  writeFileSync(join(root, "spec/ui-behavior/Test.tla"), "Safe == TRUE\n");
  writeFileSync(
    join(root, "spec/ui-behavior/Test.cfg"),
    "SPECIFICATION Spec\nINVARIANTS\n  Safe\n",
  );
  const ledger = {
    schemaVersion: 1,
    behaviors: [
      {
        id: "test",
        claim: "A scoped claim",
        limits: "A clear limitation",
        implementation: ["implementation.ts"],
        evidence: [
          {
            kind: "model",
            path: "spec/ui-behavior/Test.tla",
            config: "spec/ui-behavior/Test.cfg",
            invariants: ["Safe"],
            scope: "Finite model",
          },
        ],
      },
    ],
  };
  return { root, ledger };
}

it("accepts a model entry whose listed invariant is configured and defined", () => {
  const { root, ledger } = fixture();
  assert.deepEqual(validateLedger(ledger, root), []);
});

it("rejects an unregistered model and missing evidence scope", () => {
  const { root, ledger } = fixture();
  writeFileSync(join(root, "spec/ui-behavior/Other.cfg"), "");
  mkdirSync(join(root, "spec/auth-verification"), { recursive: true });
  writeFileSync(join(root, "spec/auth-verification/Other.cfg"), "");
  ledger.behaviors[0].evidence[0].scope = "";
  const errors = validateLedger(ledger, root);
  assert.ok(
    errors.some((error) => error.includes("Unregistered model config")),
  );
  assert.ok(
    errors.some((error) => error.includes("spec/auth-verification/Other.cfg")),
  );
  assert.ok(errors.some((error) => error.includes("evidence scope")));
});

it("rejects an invariant omitted from the config, even if it appears elsewhere", () => {
  const { root, ledger } = fixture();
  writeFileSync(
    join(root, "spec/ui-behavior/Test.cfg"),
    "SPECIFICATION Spec\nCONSTANTS\n  Safe\n",
  );
  assert.ok(
    validateLedger(ledger, root).some((error) =>
      error.includes("invariants must match"),
    ),
  );
});

it("rejects a transition law the ledger does not list or the model lacks", () => {
  const { root, ledger } = fixture();
  writeFileSync(
    join(root, "spec/ui-behavior/Test.cfg"),
    "SPECIFICATION Spec\nINVARIANTS\n  Safe\nPROPERTIES\n  Keeps\n",
  );
  const errors = validateLedger(ledger, root);
  assert.ok(errors.some((error) => error.includes("properties must match")));
  assert.ok(errors.some((error) => error.includes("Keeps is not in")));
  writeFileSync(
    join(root, "spec/ui-behavior/Test.tla"),
    "Safe == TRUE\nKeeps == [][TRUE]_x\n",
  );
  ledger.behaviors[0].evidence[0].properties = ["Keeps"];
  assert.deepEqual(validateLedger(ledger, root), []);
});

it("rejects a model entry pointing to a different configuration", () => {
  const { root, ledger } = fixture();
  writeFileSync(
    join(root, "spec/ui-behavior/Other.cfg"),
    "INVARIANTS\n  Safe\n",
  );
  ledger.behaviors[0].evidence[0].config = "spec/ui-behavior/Other.cfg";
  assert.ok(
    validateLedger(ledger, root).some((error) =>
      error.includes("matching pair"),
    ),
  );
});

it("rejects a missing implementation, duplicate behavior, and paths outside the repository", () => {
  const { root, ledger } = fixture();
  ledger.behaviors[0].implementation = ["../outside.ts", "missing.ts"];
  ledger.behaviors.push(ledger.behaviors[0]);
  const errors = validateLedger(ledger, root);
  assert.ok(errors.some((error) => error.includes("outside.ts")));
  assert.ok(errors.some((error) => error.includes("missing.ts")));
  assert.ok(errors.some((error) => error.includes("duplicate behavior")));
});

const repository = resolve(import.meta.dirname, "../..");
const run = (status, output, timedOut = false) => ({
  status,
  output,
  timedOut,
});

const model = `VARIABLES open, count
Init == open = FALSE
Close ==
  /\\ open
  /\\ count < MaxCount
  /\\ open' = FALSE
  /\\ count' = IF open THEN 1 ELSE count
Closed == [][Close => open' = FALSE]_vars
Next == Close
====`;

it("breaks actions only, never a law or a bound of the model", () => {
  assert.deepEqual(
    mutants(model).map(({ at }) => at),
    ["Close:4", "Close:6", "Close:7", "Close:7"],
  );
  for (const { source } of mutants(model)) {
    assert.notEqual(source, model);
    assert.ok(source.includes("Closed == [][Close => open' = FALSE]_vars"));
    assert.ok(source.includes("count < MaxCount"));
  }
});

it("reads a TLC verdict and refuses to judge an unfinished run", () => {
  assert.equal(verdict(run(0, "No error has been found.")), "passed");
  assert.equal(verdict(run(12, "Error: Invariant Safe is violated.")), "Safe");
  assert.equal(
    verdict(run(13, "Error: Action property Keeps is violated.")),
    "Keeps",
  );
  assert.equal(verdict(run(75, "not completely specified")), "malformed");
  assert.throws(() => verdict(run(1, "")), /did not finish/);
  assert.throws(() => verdict(run(null, "")), /did not finish/);
  assert.throws(() => verdict(run(null, "", true)), /timed out/);
});

it("lets the number of unnoticed faults fall and never rise", () => {
  const recorded = { A: { mutants: 9, survivors: 3 } };
  const measured = (survivors) => ({ A: { mutants: 9, survivors } });
  assert.deepEqual(compare(recorded, measured(3)), []);
  assert.match(compare(recorded, measured(4))[0], /add a law/);
  assert.match(compare(recorded, measured(2))[0], /record 2 survivors/);
  assert.match(compare({}, measured(0))[0], /not recorded/);
  assert.match(compare(recorded, {})[0], /not a model/);
  assert.throws(() => lowered(recorded, measured(4)), /add a law/);
  assert.deepEqual(lowered(recorded, measured(1)), measured(1));
});

it("accepts a proof only from a finished solver, and a fault only when refuted", () => {
  const proved = run(0, "The outcome is: NoError");
  const refuted = run(12, "The outcome is: Error");
  assert.equal(judge("step", proved), null);
  assert.equal(judge("step", refuted), "counterexample");
  assert.match(judge("step", run(255, "")), /did not finish/);
  assert.match(judge("step", run(0, "")), /did not finish/);
  assert.equal(judge("fault", refuted), null);
  assert.match(judge("fault", proved), /not refuted/);
  assert.match(judge("fault", run(255, "")), /not refuted/);
  assert.equal(judge("fault", run(null, "", true)), "timed out");
});

it("pairs every committed proof with a model, its laws and one exact fault", () => {
  const manifest = JSON.parse(
    readFileSync(
      join(repository, "spec/formal-verification/model-checks.json"),
      "utf8",
    ),
  );
  const provable = provableModels(repository);
  for (const proof of pairProofs(manifest, provable)) {
    const source = readFileSync(join(repository, proof.model), "utf8");
    assert.notEqual(applyFault(source, proof.fault), source);
    for (const step of proof.steps)
      assert.ok(source.includes(`${step} ==`), `${proof.model}: ${step}`);
  }
  assert.throws(() => pairProofs(manifest, provable.slice(1)), /must match/);
  const [, step] = checksFor({ steps: ["Moves"] }, ["Safe"]);
  assert.ok(step.args.includes("--inv=IndInv,Safe,Moves"));
});

it("finds the subsystem models without a list", () => {
  const names = subsystemModels(repository).map(({ model: name }) => name);
  assert.ok(names.includes("TutorialPause"));
  assert.ok(names.includes("VaultPresentation"));
});
