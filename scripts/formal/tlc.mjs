/** Running model checkers: the pinned TLC, its models, and how a run is read. */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { basename, join, resolve } from "node:path";

const TLC_SHA256 =
  "936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88";

export function tlcJar(jar = process.env.TLA2TOOLS_JAR) {
  if (!jar)
    throw new Error("TLA2TOOLS_JAR unset; see spec/ui-behavior/README.md");
  const digest = createHash("sha256").update(readFileSync(jar)).digest("hex");
  if (digest !== TLC_SHA256) throw new Error("TLA2TOOLS_JAR digest mismatch");
  return resolve(jar);
}

/** Subsystem models, found by directory so that none can be left off a list. */
export function subsystemModels(root) {
  const base = "spec/formal-verification";
  return readdirSync(join(root, base), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => modelsIn(root, `${base}/${entry.name}`));
}

/** Every TLA+ model in the repository. */
export function behaviorModels(root) {
  return [
    ...modelsIn(root, "spec/ui-behavior"),
    ...modelsIn(root, "spec/auth-verification"),
    ...subsystemModels(root),
  ];
}

function modelsIn(root, directory) {
  const models = readdirSync(join(root, directory)).filter((name) =>
    name.endsWith(".tla"),
  );
  if (!models.length) throw new Error(`No model in ${directory}`);
  return models.sort().map((name) => {
    const model = basename(name, ".tla");
    if (!existsSync(join(root, directory, `${model}.cfg`)))
      throw new Error(`Missing configuration for ${directory}/${name}`);
    const buggy = join(root, directory, `${model}Buggy.cfg`);
    return { directory, model, buggy: existsSync(buggy) };
  });
}

export function runTlc(jar, cwd, model, config, metadata) {
  mkdirSync(metadata, { recursive: true });
  return execute(
    "java",
    [
      // Small models: JVM start-up is most of a run, so skip the slow compiler.
      "-XX:TieredStopAtLevel=1",
      "-XX:+UseSerialGC",
      "-Xmx1g",
      // TLC unpacks its standard modules here and deletes them on exit, so runs
      // that share the directory break each other's parsing.
      `-Djava.io.tmpdir=${metadata}`,
      "-cp",
      jar,
      "tlc2.TLC",
      "-metadir",
      metadata,
      "-config",
      config,
      `${model}.tla`,
    ],
    { cwd, timeout: 120_000 },
  );
}

/**
 * `passed`, the name of the law that failed, `temporal`, `deadlock`, or
 * `malformed` for a model TLC cannot evaluate or parse. Any other exit, such as
 * a JVM killed under load, says nothing about the model and is an error.
 */
export function verdict({ status, output, timedOut }) {
  if (timedOut) throw new Error("TLC timed out; a verdict needs a full run");
  if (status === 0 && output.includes("No error has been found"))
    return "passed";
  const law =
    /(?:Invariant|Action property|property) (\w+) (?:is|was) violated/.exec(
      output,
    );
  if (law) return law[1];
  if (/properties were violated/.test(output)) return "temporal";
  if (output.includes("Deadlock reached")) return "deadlock";
  if (status === 75 || status === 150) return "malformed";
  throw new Error(`TLC did not finish (exit ${status}): ${output.slice(-500)}`);
}

/** Run a command to its end. A run past `timeout` is reported, never judged. */
export function execute(command, args, { cwd, env, timeout }) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
    });
    let output = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeout);
    const collect = (chunk) => {
      output += chunk;
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("error", (error) => {
      clearTimeout(timer);
      fail(error);
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      done({ status, output, timedOut });
    });
  });
}

/** Map with bounded concurrency; results keep the order of `items`. */
export async function pooled(
  items,
  work,
  width = Math.min(4, availableParallelism()),
) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: width }, worker));
  return results;
}
