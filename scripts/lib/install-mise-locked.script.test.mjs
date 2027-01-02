import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as nodeTest from "node:test";
import { repoRootFromHere } from "./ci-changed-areas.mjs";

const { describe, it } =
  process.env.VITEST === "true" ? await import("vitest") : nodeTest;

const root = repoRootFromHere();

const toolsRel = "scripts/release/deep-tools.sh";
const scriptRel = "scripts/lib/install-mise-locked.sh";
const pinsRel = "scripts/lib/mise-pins.sh";

function read(rel) {
  return readFileSync(join(root, rel), "utf8");
}

function pin(text, name, prefix = "") {
  const match = text.match(new RegExp(`^${prefix}${name}=(\\S+)$`, "m"));
  assert.ok(match, name);
  return match[1];
}

function lines(path) {
  return readFileSync(path, "utf8").trim().split("\n");
}

function stub(bin, name, ...commands) {
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    join(bin, name),
    ["#!/usr/bin/env bash", ...commands, ""].join("\n"),
    { mode: 0o755 },
  );
}

function runner() {
  const { path: work, remove } = mkdtempDisposableSync(
    join(tmpdir(), "ci-tools-"),
  );
  const bin = join(work, "bin");
  const githubEnv = join(work, "github-env");
  const githubPath = join(work, "github-path");
  function run(script, check, env) {
    return spawnSync("bash", [script, check], {
      cwd: work,
      encoding: "utf8",
      env: {
        ...env,
        PATH: `${bin}:${process.env.PATH}`,
        GITHUB_ENV: githubEnv,
        GITHUB_PATH: githubPath,
      },
    });
  }
  return { work, bin, githubEnv, githubPath, run, [Symbol.dispose]: remove };
}

function deepTools({ work, run }, check, env = {}) {
  const temp = join(work, "runner");
  mkdirSync(temp);
  return run(join(root, toolsRel), check, {
    ...process.env,
    ...env,
    RUNNER_TEMP: temp,
    COMMAND_LOG: join(work, "commands.log"),
  });
}

describe("formal proof toolchain installation", () => {
  it("pins the release archive and rejects a corrupt download before extraction", () => {
    const tools = read(toolsRel);
    assert.ok(
      tools.includes(
        "leanprover/lean4/releases/download/v4.24.0/lean-4.24.0-linux.tar.zst",
      ),
    );
    assert.ok(
      tools.includes(
        "b14f5e5159219dd1a1956c3b806813319f5e94ccd5bdfd56f54520609a5bb5ec",
      ),
    );
    using f = runner();
    stub(
      f.bin,
      "curl",
      'while [ "$1" != "-o" ]; do shift; done',
      'printf corrupt > "$2"',
    );
    stub(f.bin, "tar", 'printf extracted > "$COMMAND_LOG"');
    const result = deepTools(f, "formal-proofs");
    assert.notEqual(result.status, 0);
    assert.equal(existsSync(join(f.work, "commands.log")), false);
    assert.equal(existsSync(f.githubEnv), false);
  });
});

describe("Rust checks that start cargo again", () => {
  // A mise shim would return the pinned stable Rust rather than rustup's nightly.
  for (const check of [
    "miri",
    "fuzz-rust",
    "mutation-rust",
    "mutation-rust-storage",
    "mutation-rust-gateway",
  ]) {
    it(`finds rustup's cargo before a mise shim for ${check}`, () => {
      using f = runner();
      const home = join(f.work, "cargo-home");
      const rustup = join(home, "bin");
      stub(f.bin, "cargo", 'echo shim >> "$COMMAND_LOG"');
      stub(rustup, "cargo", 'echo rustup >> "$COMMAND_LOG"');
      const result = deepTools(f, check, { CARGO_HOME: home });
      assert.equal(result.stderr, "");
      assert.equal(result.status, 0);
      const callers = lines(join(f.work, "commands.log"));
      assert.deepEqual(new Set(callers), new Set(["rustup"]));
      // The last line comes first on the next step's PATH.
      assert.equal(lines(f.githubPath).at(-1), rustup);
    });
  }
});

/**
 * A throwaway checkout holding the real script, a stub mise packed as the
 * pinned tarball, and a stub curl that serves it.
 */
function prepareStubInstall({ work, bin, githubEnv, githubPath }) {
  const lib = join(work, "repo/scripts/lib");
  const pack = join(work, "pack/mise/bin");
  for (const dir of [lib, join(work, "home")])
    mkdirSync(dir, { recursive: true });
  cpSync(join(root, scriptRel), join(lib, "install-mise-locked.sh"));
  writeFileSync(join(work, "repo/mise.toml"), "");
  writeFileSync(join(work, "repo/mise.lock"), "");
  stub(
    pack,
    "mise",
    'if [[ "$1" == env ]]; then',
    "  printf '%s\\n' 'CARGO_TARGET_DIR=/cache/cargo-target' 'RUSTUP_TOOLCHAIN=1.99.0' 'PATH=/stub/shims:/usr/bin'",
    "fi",
    "exit 0",
  );
  const tarball = join(work, "mise.tar.gz");
  const tar = spawnSync(
    "tar",
    ["-czf", tarball, "-C", join(work, "pack"), "mise/bin/mise"],
    { encoding: "utf8" },
  );
  assert.equal(tar.status, 0, tar.stderr);
  const sum = spawnSync("sha256sum", [tarball], { encoding: "utf8" });
  assert.equal(sum.status, 0, sum.stderr);
  const digest = sum.stdout.split(" ")[0];
  writeFileSync(
    join(lib, "mise-pins.sh"),
    `MISE_VERSION=0.0.0\nMISE_SHA256_LINUX_X64=${digest}\nMISE_SHA256_LINUX_ARM64=${digest}\n`,
  );
  // The stub serves the prepared tarball for whatever URL is requested.
  stub(
    bin,
    "curl",
    'out=""',
    "while [[ $# -gt 0 ]]; do",
    '  if [[ "$1" == --output ]]; then out="$2"; shift; fi',
    "  shift",
    "done",
    `cp ${JSON.stringify(tarball)} "$out"`,
  );
  writeFileSync(githubEnv, "");
  writeFileSync(githubPath, "");
  return join(lib, "install-mise-locked.sh");
}

describe("locked mise bootstrap", () => {
  it("pins match the devcontainer image", () => {
    const pins = read(pinsRel);
    // .cursor/Dockerfile left this repo with the AI-harness dotfiles (#2538).
    const devcontainer = read(".devcontainer/Dockerfile");
    for (const name of [
      "MISE_VERSION",
      "MISE_SHA256_LINUX_X64_MUSL",
      "MISE_SHA256_LINUX_ARM64_MUSL",
    ]) {
      assert.equal(pin(devcontainer, name, "ARG "), pin(pins, name), name);
    }
    assert.match(pin(pins, "MISE_VERSION"), /^\d+\.\d+\.\d+$/u);
    assert.match(pin(pins, "MISE_SHA256_LINUX_X64"), /^[a-f0-9]{64}$/u);
    assert.match(pin(pins, "MISE_SHA256_LINUX_ARM64"), /^[a-f0-9]{64}$/u);
    assert.match(pin(pins, "MISE_SHA256_LINUX_X64_MUSL"), /^[a-f0-9]{64}$/u);
    assert.match(pin(pins, "MISE_SHA256_LINUX_ARM64_MUSL"), /^[a-f0-9]{64}$/u);
    assert.notEqual(
      pin(pins, "MISE_SHA256_LINUX_X64_MUSL"),
      pin(pins, "MISE_SHA256_LINUX_ARM64_MUSL"),
    );
    assert.match(devcontainer, /linux-x64-musl/);
    assert.match(devcontainer, /linux-arm64-musl/);
  });

  it("exports the mise.toml environment to later steps, without PATH", () => {
    // Run the real script against a stub mise and a stub curl. mise-action
    // exported the [env] table to GITHUB_ENV; cd-ghcr-publish.yml uploads from
    // ${{ env.CARGO_TARGET_DIR }}, which is empty if the installer does not.
    using f = runner();
    const { work, githubEnv, githubPath } = f;
    const run = f.run(prepareStubInstall(f), "rust", {
      HOME: join(work, "home"),
      GITHUB_WORKSPACE: join(work, "repo"),
    });
    assert.equal(run.status, 0, run.stderr);
    const exported = lines(githubEnv);
    assert.ok(exported.includes("CARGO_TARGET_DIR=/cache/cargo-target"));
    assert.ok(exported.includes("RUSTUP_TOOLCHAIN=1.99.0"));
    assert.ok(exported.includes("MISE_YES=1"));
    assert.equal(
      exported.some((line) => line.startsWith("PATH=")),
      false,
    );
    assert.match(readFileSync(githubPath, "utf8"), /\.local\/bin\n/u);
  });

  it("installs the pinned tarball and locked tools", () => {
    const script = read(scriptRel);
    assert.match(script, /set -euo pipefail/u);
    assert.match(script, /sha256sum -c --strict/u);
    assert.match(script, /install --locked "\$@"/u);
    assert.match(script, /source "\$\{script_dir\}\/mise-pins\.sh"/u);
    assert.match(
      script,
      /https:\/\/github\.com\/jdx\/mise\/releases\/download\/v\$\{MISE_VERSION\}\/\$\{archive\}/u,
    );
    assert.match(
      script,
      /mise-v\$\{MISE_VERSION\}-\$\{mise_target\}\.tar\.gz/u,
    );
    assert.match(script, /--retry 5 --retry-delay 2/u);
    assert.doesNotMatch(
      script,
      /jdx\/mise-action|packslip|tar\.zst|api\.github\.com/u,
    );
    assert.doesNotMatch(script, /curl[^\n]*\|\s*(?:ba)?sh/u);
    for (const path of [scriptRel, pinsRel]) {
      const syntax = spawnSync("bash", ["-n", join(root, path)], {
        encoding: "utf8",
      });
      assert.equal(syntax.status, 0, syntax.stderr);
    }
  });
});
