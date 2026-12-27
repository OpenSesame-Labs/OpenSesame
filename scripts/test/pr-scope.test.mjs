import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const gate = fileURLToPath(
  new URL("../quality/pr-scope-gate.mjs", import.meta.url),
);

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "pr-scope-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  function add(path) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), "change");
    git("add", path);
  }
  function commit() {
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.org",
      "commit",
      "--no-gpg-sign",
      "-qm",
      "slice",
    );
    return git("rev-parse", "HEAD");
  }
  git("init", "-q", "-b", "topic");
  add("README.md");
  const main = commit();
  git("update-ref", "refs/remotes/origin/main", main);
  function run(mode, input = "", pr = {}) {
    const event = join(cwd, "event.json");
    writeFileSync(event, JSON.stringify({ pull_request: pr }));
    writeFileSync(join(cwd, "stdin"), input);
    const fd = openSync(join(cwd, "stdin"), "r");
    try {
      return spawnSync(process.execPath, [gate, mode], {
        cwd,
        encoding: "utf8",
        stdio: [fd, "pipe", "pipe"],
        env: {
          ...process.env,
          GITHUB_EVENT_PATH: event,
          PATH: `${cwd}:${process.env.PATH}`,
        },
      });
    } finally {
      closeSync(fd);
    }
  }
  return { git, add, commit, run, main, cwd };
}

test("staged paths count both sides of moves and ignore unstaged files and shared metadata", (t) => {
  const { git, add, commit, run } = fixture(t);
  add("packages/a/file");
  add("package-lock.json");
  add("docs/note.md");
  add("apps/b/other");
  git("restore", "--staged", "apps/b/other");
  assert.equal(run("--staged").status, 0);
  commit();
  git("mv", "packages/a/file", "apps/b/moved");
  assert.match(run("--staged").stderr, /apps\/b, packages\/a/u);
});

test("check every pushed tip against its own base, including earlier commits", (t) => {
  const { git, add, commit, run } = fixture(t);
  add("crates/a/file");
  const parent = commit();
  git("branch", "parent");
  add("packages/b/file");
  const child = commit();
  git("branch", "child");
  git("switch", "-q", "parent");
  const refs = `refs/heads/parent ${parent} refs/heads/parent ${"0".repeat(40)}\nrefs/heads/child ${child} refs/heads/child ${parent}\n(delete) ${"0".repeat(40)} refs/heads/old ${child}\n`;
  assert.match(run("--push-refs", refs).stderr, /crates\/a, packages\/b/u);
  git("config", "branch.child.prBase", "refs/heads/parent");
  assert.equal(run("--push-refs", refs).status, 0);
});

test("CI uses PR SHAs, requires native membership and draft status above main", (t) => {
  const { cwd, add, commit, run, main } = fixture(t);
  add("tests/fuzz/cargo/file");
  const base = commit();
  add("tools/oxlint/anti-slop/file");
  const head = commit();
  const pr = {
    number: 3,
    base: { ref: "parent", sha: base },
    head: { sha: head },
    draft: true,
  };
  const check = () => run("--pr", "", pr);
  const gh = join(cwd, "gh");
  writeFileSync(gh, "#!/bin/sh\necho false\n", { mode: 0o755 });
  assert.match(check().stderr, /gh stack submit/u);
  writeFileSync(gh, "#!/bin/sh\necho true\n");
  assert.equal(check().status, 0);
  pr.stack = { number: 1 };
  pr.draft = false;
  pr.body =
    "## Rollback\r\nAction: Revert this PR\r\nVerify: Run the parser tests";
  assert.match(check().stderr, /draft/u);
  pr.base = { ref: "main", sha: main };
  assert.match(check().stderr, /tests\/fuzz\/cargo, tools\/oxlint\/anti-slop/u);
  pr.head.sha = base;
  pr.stack = undefined;
  assert.equal(check().status, 0);
});

test("ready PRs require an independent rollback action and verification in the section", (t) => {
  const { run, main } = fixture(t);
  for (const body of [
    null,
    "## Rollback\nAction: <!-- revert -->\nVerify: check",
    "## Rollback\nAction: TBD\nVerify: check",
    "## Rollback\nAction: Revert the commit\n## Other\nVerify: check",
  ]) {
    const result = run("--pr", "", {
      base: { sha: main, ref: "main" },
      head: { sha: main },
      body,
    });
    assert.match(result.stderr, /Fill in ## Rollback/u);
  }
});

test("line budget counts deletions and additions but excludes lockfile churn", (t) => {
  const { cwd, add, git, commit, run } = fixture(t);
  function stage(path, lines) {
    writeFileSync(join(cwd, path), "x\n".repeat(lines));
    git("add", path);
  }
  stage("package-lock.json", 500);
  stage("old", 201);
  commit();
  git("rm", "-q", "old");
  stage("new", 199);
  stage("package-lock.json", 1);
  const exact = run("--staged");
  assert.equal(exact.status, 0);
  assert.match(exact.stderr, /Approaching.*400\/400/u);
  add("extra");
  const over = run("--staged");
  assert.equal(over.status, 1);
  assert.match(over.stderr, /401\/400.*"old" \(201\).*Split/u);
  commit();
  assert.equal(run("--push-refs").status, 0);
});

test("CI and push both reject a 21-file branch, including binary files", (t) => {
  const { git, cwd, commit, run, main } = fixture(t);
  for (let i = 0; i < 21; i++) {
    const file = `image${i}`;
    writeFileSync(join(cwd, file), "\0image");
    git("add", file);
  }
  const sha = commit();
  assert.match(run("--push-refs").stderr, /21\/20 files/u);
  assert.match(
    run("--pr", "", { base: { ref: "main", sha: main }, head: { sha } }).stderr,
    /21\/20 files/u,
  );
});
