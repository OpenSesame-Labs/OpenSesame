#!/usr/bin/env node
/**
 * Do the laws of a model say anything its actions do not already say? Each
 * model is broken in many small ways and its unchanged laws are checked again.
 * `model-checks.json` records how many faults go unnoticed; the number may
 * only fall (ADR 0231). Name models to see their survivors:
 *
 *   npm run verify:law-strength -- VaultPresentation
 *   npm run verify:law-strength -- --record    # after adding laws; never up
 */
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { behaviorModels, pooled, runTlc, tlcJar, verdict } from "./tlc.mjs";

const root = resolve(import.meta.dirname, "../..");
const recordPath = "spec/formal-verification/model-checks.json";

/**
 * Small faults in the actions of a TLA+ model: a guard dropped, a Boolean
 * update flipped, a branch condition fixed. The laws are left alone, so a
 * surviving mutant is a change of behavior no law speaks about.
 *
 * This works on lines. Conditions spread over several lines are not mutated.
 */
const DEFINITION = /^([A-Z]\w*)(?:\([^)]*\))? *==/;
const STOP = /^(VARIABLES?|CONSTANTS?|====)/;

/** Definitions that update a variable, which excludes laws and `[][…]_vars`. */
function actions(lines) {
  const found = [];
  let current = null;
  lines.forEach((line, index) => {
    const name = DEFINITION.exec(line)?.[1];
    if (name) {
      current = { name, start: index, end: index };
      found.push(current);
    } else if (STOP.test(line)) current = null;
    else if (current && line.trim()) current.end = index;
  });
  return found.filter(({ name, start, end }) => {
    if (/^(Next|Spec|Init|Buggy)/.test(name)) return false;
    const body = lines.slice(start, end + 1).join("\n");
    return /\w' *(=|\\in)/.test(body) && !/=>|\[\]\[/.test(body);
  });
}

const balanced = (text) => text.split("(").length === text.split(")").length;

function flips(line) {
  return [...line.matchAll(/(\w+' *= *)(TRUE|FALSE)\b/g)].map((match) => {
    const flipped = match[2] === "TRUE" ? "FALSE" : "TRUE";
    const end = match.index + match[0].length;
    return line.slice(0, match.index) + match[1] + flipped + line.slice(end);
  });
}

function droppedGuard(line) {
  const match = /^(.*?(?:==)? *\/\\ )([^']+)$/.exec(line);
  if (!match) return [];
  const guard = match[2].trim();
  const structural = /UNCHANGED|^IF|^LET|\\in /.test(guard);
  // A model's own bound is not behavior; without it TLC would not finish.
  if (/^[\w.]+ < (Max\w+|\d+)$/.test(guard)) return [];
  const continues = /[({,=]$|\\\/$|\/\\$/.test(guard);
  return structural || continues || !balanced(guard) ? [] : [`${match[1]}TRUE`];
}

function fixedBranches(line) {
  return [...line.matchAll(/IF (.+?) *(?:THEN|$)/g)]
    .map((match) => match[1])
    .filter((when) => balanced(when) && !/^\s*\/\\|\/\\$|\\\/$/.test(when))
    .flatMap((when) =>
      ["TRUE", "FALSE"].map((value) =>
        line.replace(`IF ${when}`, () => `IF ${value}`),
      ),
    );
}

export function mutants(source) {
  const lines = source.split("\n");
  return actions(lines).flatMap(({ name, start, end }) => {
    const found = [];
    for (let index = start; index <= end; index++) {
      const line = lines[index];
      if (line.trim().startsWith("\\*")) continue;
      const changed = [
        ...flips(line),
        ...droppedGuard(line),
        ...fixedBranches(line),
      ];
      for (const text of changed)
        if (text !== line)
          found.push({
            at: `${name}:${index + 1}`,
            change: `${line.trim()}  ->  ${text.trim()}`,
            source: lines.with(index, text).join("\n"),
          });
    }
    return found;
  });
}

/** A record that `--record` may write: new models enter, none gets weaker. */
export function lowered(recorded, measured) {
  for (const [model, { survivors }] of Object.entries(measured))
    if (recorded[model] && survivors > recorded[model].survivors)
      throw new Error(`${model}: ${survivors} faults go unnoticed; add a law`);
  return measured;
}

/** Survivors may fall, and then the record must follow them down. */
export function compare(recorded, measured) {
  const errors = [];
  for (const [model, { mutants: total, survivors }] of Object.entries(
    measured,
  )) {
    const limit = recorded[model]?.survivors;
    if (limit === undefined)
      errors.push(`${model}: not recorded (${survivors} of ${total} survive)`);
    else if (survivors > limit)
      errors.push(
        `${model}: ${survivors} faults go unnoticed, ${limit} recorded; add a law`,
      );
    else if (survivors < limit || total !== recorded[model].mutants)
      errors.push(
        `${model}: record ${survivors} survivors of ${total} in ${recordPath}`,
      );
  }
  for (const model of Object.keys(recorded))
    if (!measured[model]) errors.push(`${model}: recorded but not a model`);
  return errors;
}

async function judge(jar, scratch, job, index) {
  const cwd = join(scratch, String(index));
  mkdirSync(cwd);
  const { directory, model, mutant } = job;
  writeFileSync(join(cwd, `${model}.tla`), mutant.source);
  writeFileSync(
    join(cwd, `${model}.cfg`),
    readFileSync(join(root, directory, `${model}.cfg`)),
  );
  const result = await runTlc(
    jar,
    cwd,
    model,
    `${model}.cfg`,
    join(cwd, "states"),
  );
  rmSync(cwd, { recursive: true, force: true });
  return verdict(result);
}

async function main(args) {
  const record = args.includes("--record");
  const only = args.filter((arg) => arg !== "--record");
  if (record && only.length) throw new Error("--record measures every model");
  const jar = tlcJar();
  const all = behaviorModels(root);
  const models = all.filter(
    ({ model }) => !only.length || only.includes(model),
  );
  if (!models.length) throw new Error(`No such model: ${only.join(", ")}`);
  const jobs = models.flatMap(({ directory, model }) => {
    const source = readFileSync(join(root, directory, `${model}.tla`), "utf8");
    // The unchanged model goes first: were it broken, every mutant would be too.
    return [{ at: "original", source }, ...mutants(source)].map((mutant) => ({
      directory,
      model,
      mutant,
    }));
  });
  const scratch = mkdtempSync(join(tmpdir(), "opensesame-laws-"));
  let outcomes;
  try {
    outcomes = await pooled(jobs, (job, index) =>
      judge(jar, scratch, job, index),
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  const measured = Object.fromEntries(
    models.map(({ model }) => [model, { mutants: 0, survivors: 0 }]),
  );
  jobs.forEach(({ model, mutant }, index) => {
    if (mutant.at === "original") {
      if (outcomes[index] === "passed") return;
      throw new Error(`${model}: the unchanged model is ${outcomes[index]}`);
    }
    // A mutant that is not a model any more was not caught by a law.
    if (outcomes[index] === "malformed") return;
    measured[model].mutants += 1;
    if (outcomes[index] !== "passed") return;
    measured[model].survivors += 1;
    if (only.length) console.log(`${model} ${mutant.at}  ${mutant.change}`);
  });
  if (only.length) {
    console.log(JSON.stringify(measured, null, 2));
    return;
  }
  const manifest = JSON.parse(readFileSync(join(root, recordPath), "utf8"));
  const recorded = manifest.unnoticedFaults;
  if (record) {
    const unnoticedFaults = lowered(recorded, measured);
    const text = JSON.stringify({ ...manifest, unnoticedFaults }, null, 2);
    writeFileSync(join(root, recordPath), `${text}\n`);
    return;
  }
  const errors = compare(recorded, measured);
  for (const error of errors) console.error(error);
  if (errors.length) process.exitCode = 1;
  else {
    const faults = Object.values(measured).reduce(
      (sum, { mutants: count }) => sum + count,
      0,
    );
    console.log(`${faults} faults tried; no model lost ground`);
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main(process.argv.slice(2));
