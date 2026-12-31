import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { repoRootFromHere } from "./ci-changed-areas.mjs";

const root = repoRootFromHere();

/** The exact line the native Go job runs to choose its build tags. */
function tagsCommand() {
  const workflow = readFileSync(
    join(root, ".github/workflows/codeql.yml"),
    "utf8",
  );
  const lines = workflow
    .split("\n")
    .filter((line) => line.trim().startsWith('tags="$(node '));
  expect(lines).toHaveLength(1);
  return `set -euo pipefail\n${lines[0].trim()}\nprintf '%s' "$tags"`;
}

function selectTags(compilerTags) {
  const directory = mkdtempSync(join(tmpdir(), "opensesame-codeql-native-"));
  try {
    symlinkSync(join(root, "tools"), join(directory, "tools"));
    const records = join(directory, ".codeql-native");
    mkdirSync(records);
    writeFileSync(join(records, "audit-tags.json"), '"netgo,ts_omit_ssh"');
    writeFileSync(join(records, "audit-compiler-tags.txt"), compilerTags);
    return spawnSync("bash", ["-c", tagsCommand()], {
      cwd: directory,
      encoding: "utf8",
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

it("builds native Go with the tags the audit recorded", () => {
  const result = selectTags("goexperiment.jsonv2\ntailscale_go\n");
  expect(result.stderr).toBe("");
  expect(result.stdout).toBe("netgo,ts_omit_ssh");
});

it("stops when the compiler is not Tailscale's", () => {
  const result = selectTags("goexperiment.jsonv2\n");
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("final production feature selection");
});
