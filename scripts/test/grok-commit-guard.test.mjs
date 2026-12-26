import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { assertCommitSignedByGrok } from "../dev/grok-commit-guard.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("grok-commit-guard rejects an unsigned commit line", () => {
  assert.throws(
    () =>
      assertCommitSignedByGrok({
        signature: "N",
        authorEmail: "noreply@x.ai",
      }),
    /refuses unsigned/,
  );
});

test("grok-commit-guard accepts cursor[bot] with Grok co-author when signed", () => {
  assert.doesNotThrow(() =>
    assertCommitSignedByGrok({
      signature: "G",
      authorEmail: "206951365+cursor[bot]@users.noreply.github.com",
      authorName: "cursor[bot]",
      message: "fix\n\nCo-authored-by: Grok <noreply@x.ai>",
    }),
  );
});

test("grok-commit-guard CLI rejects unsigned range in a temp repo", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "grok-guard-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (args) => {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return result;
  };
  run(["init", "-b", "main"]);
  mkdirSync(join(dir, "hooks"));
  run(["config", "user.email", "noreply@x.ai"]);
  run(["config", "user.name", "Grok"]);
  run(["config", "commit.gpgsign", "false"]);
  run(["config", "core.hooksPath", join(dir, "hooks")]);
  run(["commit", "--allow-empty", "-m", "base"]);
  writeFileSync(join(dir, "f.txt"), "x\n");
  run(["add", "f.txt"]);
  run(["commit", "-m", "unsigned"]);
  const guard = spawnSync(
    process.execPath,
    [
      join(root, "scripts/dev/grok-commit-guard.mjs"),
      "--range",
      "HEAD~1..HEAD",
    ],
    { cwd: dir, encoding: "utf8" },
  );
  assert.notEqual(guard.status, 0);
  assert.match(guard.stderr + guard.stdout, /refuses unsigned/);
});

// grok-preflight.sh, run against a stand-in `grok` on PATH and a temp HOME.
function runPreflight(t, modelsScript) {
  const dir = mkdtempSync(join(tmpdir(), "grok-preflight-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  mkdirSync(join(dir, ".grok"));
  writeFileSync(join(dir, ".grok", "auth.json"), "{}\n");
  const grok = join(bin, "grok");
  writeFileSync(
    grok,
    `#!/usr/bin/env bash\nif [[ "$1" == models ]]; then\n${modelsScript}\nfi\nexit 1\n`,
  );
  chmodSync(grok, 0o755);
  return spawnSync("bash", [join(root, "scripts/dev/grok-preflight.sh")], {
    encoding: "utf8",
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: dir,
      GROK_SUBSCRIPTION_AUTH_SOURCE: join(dir, "absent.json"),
    },
  });
}

test("grok-preflight names a rejected login as not signed in", (t) => {
  const result = runPreflight(t, 'echo "Error: not signed in" >&2; exit 1');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /grok models check: failed/);
  assert.match(result.stderr, /Grok preflight failed: not signed in/);
});

test("grok-preflight reports a working subscription", (t) => {
  const result = runPreflight(t, "exit 0");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /grok models check: ok/);
  assert.match(result.stdout, /grok subscription: ok/);
});
