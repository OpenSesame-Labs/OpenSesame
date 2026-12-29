import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { test } from "node:test";
import { repoRootFromHere } from "../lib/ci-changed-areas.mjs";

const bin = "opensesame";
const resolver = [join(import.meta.dirname, "cargo-built-executable.mjs"), bin];
const cached = "/cache/release/opensesame";
const cross = "/triple/aarch64-unknown-linux-gnu/release/opensesame";
function resolve(input) {
  return spawnSync(process.execPath, resolver, { input, encoding: "utf8" });
}

function artifact(executable, name = bin) {
  const reason = "compiler-artifact";
  return JSON.stringify({ reason, executable, target: { name } });
}

function checkPath(expected, ...lines) {
  const result = resolve(lines.join("\n"));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), expected);
}

test("prints the last executable path for the requested bin", () => {
  const proxy = "opensesame-surrogate-proxy";
  const other = artifact(`/cache/release/${proxy}`, proxy);
  checkPath(cached, artifact(cross), artifact(cached), other);
});

test("ignores non-json lines from rustc", () => {
  checkPath(cross, "warning: example", artifact(cross));
});

test("buffers artifact JSON split across stdin chunks", async () => {
  const message = artifact(cached);
  const split = Math.floor(message.length / 2);
  const child = spawn(process.execPath, resolver, {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const result = Promise.all([once(child, "close"), text(child.stdout)]);
  child.stdin.write(message.slice(0, split));
  setTimeout(() => child.stdin.end(`${message.slice(split)}\n`), 5);
  const [[code], out] = await result;
  assert.equal(code, 0);
  assert.equal(out.trim(), cached);
});

const root = repoRootFromHere();
const cargoTest = {
  skip:
    existsSync(join(root, "Cargo.toml")) &&
    spawnSync("cargo", ["--version"]).status === 0
      ? false
      : "cargo or Cargo.toml is unavailable",
};
const invalid = "__opensesame_ci_invalid_bin__";
const format = "--message-format=json-render-diagnostics";

function invalidBinBuild(t) {
  // Check the real target, then isolate Cargo's diagnostic from dependency downloads.
  const metadata = execFileSync(
    "cargo",
    ["metadata", "--format-version=1", "--locked", "--no-deps", "--offline"],
    { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  const cli = JSON.parse(metadata).packages.find(
    (p) => p.name === "opensesame-cli",
  );
  assert.ok(cli.targets.some((t) => t.name === bin && t.kind.includes("bin")));
  const cwd = mkdtempSync(join(tmpdir(), "cargo-resolver-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const manifest = `[package]
name = "${cli.name}"
version = "0.0.0"
edition = "2021"
[[bin]]
name = "${bin}"
path = "main.rs"`;
  writeFileSync(join(cwd, "Cargo.toml"), manifest);
  writeFileSync(join(cwd, "main.rs"), "fn main() {}");
  execFileSync("cargo", ["generate-lockfile", "--offline"], { cwd });
  const target = ["-p", cli.name, "--bin", invalid];
  const args = ["build", "--locked", ...target, format];
  return spawnSync("cargo", args, { cwd, encoding: "utf8" });
}

let build;
function cargoCase(title, check) {
  test(title, cargoTest, (t) => {
    build ??= invalidBinBuild(t);
    assert.notEqual(build.status, 0);
    assert.match(build.stderr, /error: no bin target/);
    check(build);
  });
}

const invalidName =
  "surfaces rustc errors on stderr when the bin name is invalid";
cargoCase(invalidName, ({ stderr }) => assert.ok(stderr.includes(invalid)));

const piped =
  "keeps stderr visible while piping stdout JSON through the resolver";
cargoCase(piped, ({ stdout }) => {
  const result = resolve(stdout);
  assert.equal(result.status, 1);
  assert.ok(
    result.stderr.includes(`no compiler-artifact executable for bin ${bin}`),
  );
});
