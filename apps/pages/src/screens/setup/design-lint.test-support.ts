import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../../../../../", import.meta.url));
const lint = resolve(root, "scripts/quality/design-lint.mjs");

function run(files: Iterable<readonly [string, string]>, single?: string) {
  const dir = mkdtempSync(join(tmpdir(), "design-lint-"));
  try {
    for (const [file, contents] of files) {
      const path = join(dir, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, contents);
    }
    const args = [lint, "--root", dir];
    if (single) args.push(join(dir, single));
    const { error, status, stdout, stderr } = spawnSync(
      process.execPath,
      args,
      {
        cwd: root,
        encoding: "utf8",
        env: { ...process.env, NODE_OPTIONS: "" },
      },
    );
    if (error) throw error;
    if (status !== 0 && status !== 1)
      throw new Error(`Design lint exited with ${status}\n${stderr}`);
    return { code: status, output: stdout + stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function lintFile(file: string, contents: string) {
  return run([[file, contents]], file);
}

export function lintSections(files: ReadonlyMap<string, string>) {
  const prefix = "apps/pages/src/sections/";
  const result = run(
    Array.from(files, ([name, text]) => [prefix + name, text] as const),
  );
  const lines = result.output.split("\n");
  return {
    ...result,
    flagged: (file: string, rule: string) =>
      lines.some(
        (line) => line.startsWith(`${prefix}${file}:`) && line.includes(rule),
      ),
  };
}
