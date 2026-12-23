import { execFileSync } from "node:child_process";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRootFromHere } from "./ci-changed-areas.mjs";

const root = repoRootFromHere();
const script = join(root, "scripts/test/mobile-changed.sh");

function classify(path) {
  const fixture = mkdtempSync(join(tmpdir(), "opensesame-native-ci-"));
  const git = (args) =>
    execFileSync("git", args, { cwd: fixture, encoding: "utf8" }).trim();
  try {
    git(["init", "--quiet"]);
    git(["config", "user.name", "Native CI fixture"]);
    git(["config", "user.email", "native-ci@example.invalid"]);
    git(["commit", "--quiet", "--allow-empty", "-m", "baseline"]);
    const base = git(["rev-parse", "HEAD"]);
    mkdirSync(dirname(join(fixture, path)), { recursive: true });
    writeFileSync(join(fixture, path), "changed\n");
    git(["add", "."]);
    git(["commit", "--quiet", "-m", "change"]);
    return execFileSync("bash", [script], {
      cwd: fixture,
      env: {
        ...process.env,
        BASE_SHA: base,
        HEAD_SHA: git(["rev-parse", "HEAD"]),
        GITHUB_OUTPUT: "",
      },
      encoding: "utf8",
    }).trim();
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}

/** The lines of build-core.sh that default the bindgen Cargo home and target. */
function bindgenDefaultLines() {
  const build = readFileSync(
    join(root, "apps/android/scripts/build-core.sh"),
    "utf8",
  );
  return build
    .split("\n")
    .filter((line) => /^ {2}local bindgen_(cargo_home|target)=/.test(line));
}

/** The ambient environment with every Cargo cache override removed. */
function environmentWithoutCargoOverrides() {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        ![
          "OPENSESAME_BINDGEN_CARGO_HOME",
          "OPENSESAME_BINDGEN_TARGET_DIR",
          "CARGO_HOME",
          "CARGO_TARGET_DIR",
        ].includes(name),
    ),
  );
}

/** Runs build-core.sh's own default lines against `repoRoot`, then makes the cache. */
function createBindgenCache(defaults, repoRoot, env) {
  execFileSync(
    "bash",
    [
      "-euc",
      `repo_root="$1"; cache() { ${defaults.join("\n")}
mkdir -p "$bindgen_cargo_home" "$bindgen_target"
touch "$bindgen_cargo_home/.package-cache"
}; cache`,
      "--",
      repoRoot,
    ],
    { env, stdio: "pipe" },
  );
}

describe("native mobile required checks", () => {
  it("can create the default bindgen Cargo cache in a fresh checkout", () => {
    const fixture = mkdtempSync(join(tmpdir(), "opensesame-native-cache-"));
    try {
      const target = join(root, "target");
      if (lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink())
        symlinkSync(
          join(fixture, "missing-checkout-target"),
          join(fixture, "target"),
        );
      const defaults = bindgenDefaultLines();
      expect(defaults).toHaveLength(2);
      const environment = environmentWithoutCargoOverrides();
      createBindgenCache(defaults, fixture, environment);
      expect(
        lstatSync(
          join(
            fixture,
            "target/authenticator-bindgen-cargo-home/.package-cache",
          ),
        ).isFile(),
      ).toBe(true);
      const ambient = join(fixture, "ambient-cargo");
      createBindgenCache(defaults, fixture, {
        ...environment,
        CARGO_HOME: ambient,
      });
      expect(lstatSync(join(ambient, ".package-cache")).isFile()).toBe(true);
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it.each([
    "apps/android/android/app/src/main/Wallet.kt",
    "apps/android/ios/EnvelopeCore/Package.swift",
    "crates/authenticator-core/src/lib.rs",
    "Cargo.lock",
    "scripts/test/mobile-apple.sh",
    ".github/workflows/ci.yml",
  ])("tests changed native or ABI input %s", (path) => {
    expect(classify(path)).toBe("native_mobile=true");
  });

  it.each([
    "docs/native.md",
    "apps/android/README.md",
    "apps/pages/src/main.tsx",
  ])("does not require native compilers for %s", (path) => {
    expect(classify(path)).toBe("native_mobile=false");
  });

  it("fails closed when a diff cannot be determined", () => {
    const output = execFileSync("bash", [script], {
      cwd: root,
      env: { ...process.env, BASE_SHA: "", HEAD_SHA: "", GITHUB_OUTPUT: "" },
      encoding: "utf8",
    });
    expect(output.trim()).toBe("native_mobile=true");
  });

  it("makes actual platform tests and builds part of the required Rust result", () => {
    const ci = readFileSync(
      join(root, ".github/workflows/ci-prerelease-checks.yml"),
      "utf8",
    );
    const gate = ci.split("  rust-check:")[1];
    expect(gate).toContain(
      "needs: [changes, rust, android-native, apple-native]",
    );
    expect(gate).toContain('[ "$android" != "success" ]');
    expect(gate).toContain('[ "$apple" != "success" ]');
    // The platform scripts run from the trusted helper checkout.
    expect(ci).toContain("bash .ci-control/scripts/test/mobile-android.sh");
    expect(ci).toContain("bash .ci-control/scripts/test/mobile-apple.sh ios");
  });

  it("links the trusted helpers to the candidate over a cone checkout", () => {
    const workflow = readFileSync(
      join(root, ".github/workflows/ci-prerelease-checks.yml"),
      "utf8",
    );
    const restores = [
      ...workflow.matchAll(
        /- name: Restore trusted helpers beside the candidate tree\n {8}run: \|\n((?: {10}.*\n)+)/g,
      ),
    ].flatMap(([, body]) =>
      body?.includes(".ci-control/Cargo.toml") ? [body] : [],
    );
    expect(restores).toHaveLength(2);
    for (const body of restores) {
      const fixture = mkdtempSync(join(tmpdir(), "opensesame-native-links-"));
      try {
        const files = ["Cargo.toml", "Cargo.lock", "rust-toolchain.toml"];
        mkdirSync(join(fixture, "candidate/.git/info"), { recursive: true });
        mkdirSync(join(fixture, "ci-control/scripts/test"), {
          recursive: true,
        });
        for (const file of files) {
          writeFileSync(join(fixture, "candidate", file), "candidate");
          // A cone sparse checkout always brings the files at the root.
          writeFileSync(join(fixture, "ci-control", file), "trusted");
        }
        execFileSync("bash", ["-euc", body], {
          cwd: join(fixture, "candidate"),
          env: { ...process.env, RUNNER_TEMP: fixture },
          stdio: "pipe",
        });
        for (const file of files)
          expect(
            readFileSync(join(fixture, "candidate/.ci-control", file), "utf8"),
          ).toBe("candidate");
      } finally {
        rmSync(fixture, { recursive: true, force: true });
      }
    }
  });
});
