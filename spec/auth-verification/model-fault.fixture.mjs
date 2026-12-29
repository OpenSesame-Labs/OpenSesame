import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { validateJar } from "@opensesame/pages/scripts/verify-ui-model.mjs";

export function modelFixture(
  name,
  {
    constants = "",
    limitHeap = true,
    directory = import.meta.dirname,
    configuration,
  } = {},
) {
  const source = `${name}.tla`;
  const config = `${name}.cfg`;
  const original = readFileSync(join(directory, source), "utf8");
  function counterexample(invariant, model = original, spec = "Spec") {
    const jar = process.env.TLA2TOOLS_JAR;
    validateJar(jar);
    const scratch = mkdtempSync(join(tmpdir(), "opensesame-model-fault-"));
    try {
      writeFileSync(join(scratch, source), model);
      writeFileSync(
        join(scratch, config),
        configuration?.(invariant) ??
          `SPECIFICATION ${spec}\n${constants}CHECK_DEADLOCK FALSE\nINVARIANT ${invariant}\n`,
      );
      const result = spawnSync(
        "java",
        [
          "-XX:+UseParallelGC",
          ...(limitHeap ? ["-Xmx2g"] : []),
          `-Djava.io.tmpdir=${scratch}`,
          "-cp",
          resolve(jar),
          "tlc2.TLC",
          "-workers",
          "1",
          "-metadir",
          join(scratch, "state"),
          "-config",
          config,
          source,
        ],
        { cwd: scratch, encoding: "utf8" },
      );
      if (result.error) throw result.error;
      const output = `${result.stdout}\n${result.stderr}`;
      assert.notEqual(result.status, 0, "the negative control must fail");
      assert.ok(output.includes(`Invariant ${invariant} is violated`));
      return output;
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }

  function mutate(before, after) {
    assert.equal(original.split(before).length, 2, "mutation must match once");
    return original.replace(before, after);
  }

  // Each row remains an independently named test with its own TLC directory.
  return function check(title, invariant, trace, change, spec) {
    test(title, () => {
      const model = change ? mutate(...change) : original;
      const output = counterexample(invariant, model, spec);
      if (trace !== undefined) assert.match(output, trace);
    });
  };
}
