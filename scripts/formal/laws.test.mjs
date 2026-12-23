import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { it } from "node:test";
import { compare, lowered, mutants } from "./law-strength.mjs";
import {
  applyFault,
  checksFor,
  judge,
  pairProofs,
  provableModels,
} from "./symbolic.mjs";
import { subsystemModels, verdict } from "./tlc.mjs";

const root = resolve(import.meta.dirname, "../..");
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
    readFileSync(join(root, "spec/formal-verification/proofs.json"), "utf8"),
  );
  const provable = provableModels(root);
  for (const proof of pairProofs(manifest, provable)) {
    const source = readFileSync(join(root, proof.model), "utf8");
    assert.notEqual(applyFault(source, proof.fault), source);
    for (const step of proof.steps)
      assert.ok(source.includes(`${step} ==`), `${proof.model}: ${step}`);
  }
  assert.throws(() => pairProofs(manifest, provable.slice(1)), /must match/);
  const [, step] = checksFor({ steps: ["Moves"] }, ["Safe"]);
  assert.ok(step.args.includes("--inv=IndInv,Safe,Moves"));
});

it("finds the subsystem models without a list", () => {
  const names = subsystemModels(root).map(({ model: name }) => name);
  assert.ok(names.includes("TutorialPause"));
  assert.ok(names.includes("VaultPresentation"));
});
