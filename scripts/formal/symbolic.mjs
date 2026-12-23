#!/usr/bin/env node
/**
 * Unbounded proofs of the TLA+ models (ADR 0231). Apalache hands Z3 the same
 * `Next` that TLC enumerates and shows that `IndInv` is inductive:
 *
 *   base   Init => IndInv
 *   step   IndInv /\ Next => IndInv', and every configured law, before and after
 *   fault  the step fails once the model is broken as `model-checks.json` says
 *
 * The fault also shows that ConstInit and IndInv are satisfiable. Without it a
 * contradiction between them would pass both other checks.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { configuredInvariants } from "./ledger.mjs";
import { behaviorModels, execute, pooled } from "./tlc.mjs";

export const APALACHE_VERSION = "0.63.0";
export const APALACHE_JAR_SHA256 =
  "f2d43f2e279a657be50b2ecec3a013ba2915266008a2562b38412c3269347dc9";
const COUNTEREXAMPLE = 12;
const root = resolve(import.meta.dirname, "../..");
const directory = "spec/formal-verification";

export function applyFault(source, { from, to }) {
  if (source.split(from).length !== 2)
    throw new Error(`the fault must match exactly once: ${from.trim()}`);
  return source.replace(from, () => to);
}

/** Every model that states an IndInv is proved, and nothing else is listed. */
export function pairProofs(manifest, provable) {
  if (manifest.schemaVersion !== 1 || !manifest.proofs?.length)
    throw new Error("model-checks.json lists no proofs");
  const listed = manifest.proofs.map((proof) => proof.model);
  if (new Set(listed).size !== listed.length)
    throw new Error("model-checks.json lists a model twice");
  if ([...listed].sort().join() !== [...provable].sort().join())
    throw new Error(
      "model-checks.json and the models with an IndInv must match",
    );
  for (const proof of manifest.proofs)
    if (!proof.fault?.from || proof.fault.from === proof.fault.to)
      throw new Error(`${proof.model}: a proof needs a fault that breaks it`);
  return manifest.proofs;
}

export function provableModels(repo) {
  return behaviorModels(repo)
    .map(({ directory: at, model }) => `${at}/${model}.tla`)
    .filter((path) =>
      /^IndInv ==/m.test(readFileSync(join(repo, path), "utf8")),
    );
}

/** What each check must return. Anything else, a crash included, fails. */
export function judge(check, { status, output, timedOut }) {
  if (timedOut) return "timed out";
  const proved = status === 0 && output.includes("The outcome is: NoError");
  const refuted =
    status === COUNTEREXAMPLE && output.includes("The outcome is: Error");
  if (check === "fault")
    return refuted ? null : "the seeded fault was not refuted";
  if (refuted) return "counterexample";
  return proved ? null : `Apalache did not finish (exit ${status})`;
}

export function checksFor(proof, invariants) {
  const laws = ["IndInv", ...invariants, ...proof.steps].join(",");
  const step = ["--init=IndInv", `--inv=${laws}`, "--length=1"];
  return [
    { check: "base", args: ["--init=Init", "--inv=IndInv", "--length=0"] },
    { check: "step", args: step },
    { check: "fault", args: step },
  ];
}

function validateJar(jar) {
  if (!jar)
    throw new Error(
      `Set APALACHE_JAR to the Apalache ${APALACHE_VERSION} jar; see ${directory}/README.md`,
    );
  const digest = createHash("sha256").update(readFileSync(jar)).digest("hex");
  if (digest !== APALACHE_JAR_SHA256)
    throw new Error(`APALACHE_JAR is not Apalache ${APALACHE_VERSION}`);
}

/** The first violating states Apalache wrote, as TLA+. */
function counterexample(directory) {
  if (!existsSync(directory)) return "";
  const file = readdirSync(directory, { recursive: true }).find((name) =>
    /violation1?\.tla$/.test(name),
  );
  return file ? readFileSync(join(directory, file), "utf8") : "";
}

async function run(job, jar, scratch) {
  const { proof, check, args } = job;
  const name = basename(proof.model, ".tla");
  const cwd = join(scratch, `${name}-${check}`);
  mkdirSync(cwd);
  const source = readFileSync(join(root, proof.model), "utf8");
  writeFileSync(
    join(cwd, `${name}.tla`),
    check === "fault" ? applyFault(source, proof.fault) : source,
  );
  const started = Date.now();
  const result = await execute(
    "java",
    [
      "-Xmx2g",
      `-Djava.io.tmpdir=${cwd}`,
      "-jar",
      jar,
      "check",
      `--out-dir=${join(cwd, "out")}`,
      "--cinit=ConstInit",
      ...args,
      `${name}.tla`,
    ],
    { cwd, timeout: 180_000 },
  );
  const failure = judge(check, result);
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`${failure ? "FAIL" : "ok  "} ${name} ${check} ${seconds}s`);
  if (failure) {
    const lines = result.output.split("\n");
    const reason = lines.filter((line) =>
      /violat|error|exception|E@\d/i.test(line),
    );
    console.error([`${name} ${check}: ${failure}`, ...reason].join("\n"));
    console.error(counterexample(join(cwd, "out")));
  }
  return failure;
}

async function main() {
  const jar = process.env.APALACHE_JAR && resolve(process.env.APALACHE_JAR);
  validateJar(jar);
  const proofs = pairProofs(
    JSON.parse(
      readFileSync(join(root, directory, "model-checks.json"), "utf8"),
    ),
    provableModels(root),
  );
  const jobs = proofs.flatMap((proof) => {
    const config = readFileSync(
      join(root, proof.model.replace(/\.tla$/, ".cfg")),
      "utf8",
    );
    return checksFor(proof, configuredInvariants(config)).map((check) => ({
      proof,
      ...check,
    }));
  });
  const scratch = mkdtempSync(join(tmpdir(), "opensesame-apalache-"));
  try {
    const results = await pooled(jobs, (job) => run(job, jar, scratch));
    if (results.some(Boolean)) process.exitCode = 1;
    else console.log(`Proved ${proofs.length} inductive invariants`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main();
