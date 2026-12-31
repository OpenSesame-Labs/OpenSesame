import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRootFromHere } from "./ci-changed-areas.mjs";

const root = repoRootFromHere();

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "opensesame-formal-toolchain-"));
  mkdirSync(join(directory, "bin"));
  mkdirSync(join(directory, "runner"));
  return { directory, log: join(directory, "commands.log") };
}

describe("formal proof toolchain installation", () => {
  it("pins the release archive and rejects a corrupt download before extraction", () => {
    const tools = readFileSync(
      join(root, "scripts/release/deep-tools.sh"),
      "utf8",
    );
    expect(tools).toContain(
      "leanprover/lean4/releases/download/v4.24.0/lean-4.24.0-linux.tar.zst",
    );
    expect(tools).toContain(
      "b14f5e5159219dd1a1956c3b806813319f5e94ccd5bdfd56f54520609a5bb5ec",
    );
    const f = fixture();
    try {
      const bin = join(f.directory, "bin");
      writeFileSync(
        join(bin, "curl"),
        '#!/usr/bin/env bash\nwhile [ "$1" != "-o" ]; do shift; done\nprintf corrupt > "$2"\n',
        { mode: 0o755 },
      );
      writeFileSync(
        join(bin, "tar"),
        '#!/usr/bin/env bash\nprintf extracted > "$COMMAND_LOG"\n',
        { mode: 0o755 },
      );
      const envFile = join(f.directory, "github-env"),
        pathFile = join(f.directory, "github-path");
      const result = spawnSync(
        "bash",
        [join(root, "scripts/release/deep-tools.sh"), "formal-proofs"],
        {
          cwd: f.directory,
          encoding: "utf8",
          env: {
            ...process.env,
            PATH: `${bin}:${process.env.PATH}`,
            RUNNER_TEMP: join(f.directory, "runner"),
            COMMAND_LOG: f.log,
            GITHUB_ENV: envFile,
            GITHUB_PATH: pathFile,
          },
        },
      );
      expect(result.status).not.toBe(0);
      expect(existsSync(f.log)).toBe(false);
      expect(existsSync(envFile)).toBe(false);
    } finally {
      rmSync(f.directory, { recursive: true, force: true });
    }
  });
});

describe("Rust checks that start cargo again", () => {
  // Miri and cargo-fuzz start `cargo` again. A mise shim found first would hand
  // them the pinned stable Rust, which has neither tool, and would give the
  // mutation workers back the shared build directory their scripts unset.
  it.each([
    "miri",
    "fuzz-rust",
    "mutation-rust",
    "mutation-rust-storage",
    "mutation-rust-gateway",
  ])("finds rustup's cargo before a mise shim for %s", (check) => {
    const f = fixture();
    try {
      const rustup = join(f.directory, "cargo-home/bin");
      mkdirSync(rustup, { recursive: true });
      const cargo = (directory, name) =>
        writeFileSync(
          join(directory, "cargo"),
          `#!/usr/bin/env bash\necho ${name} >> "$COMMAND_LOG"\n`,
          { mode: 0o755 },
        );
      cargo(join(f.directory, "bin"), "shim");
      cargo(rustup, "rustup");
      const pathFile = join(f.directory, "github-path");
      const result = spawnSync(
        "bash",
        [join(root, "scripts/release/deep-tools.sh"), check],
        {
          cwd: f.directory,
          encoding: "utf8",
          env: {
            ...process.env,
            CARGO_HOME: join(f.directory, "cargo-home"),
            PATH: `${join(f.directory, "bin")}:${process.env.PATH}`,
            RUNNER_TEMP: join(f.directory, "runner"),
            COMMAND_LOG: f.log,
            GITHUB_ENV: join(f.directory, "github-env"),
            GITHUB_PATH: pathFile,
          },
        },
      );
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      const callers = readFileSync(f.log, "utf8").trim().split("\n");
      expect(new Set(callers)).toEqual(new Set(["rustup"]));
      // Later steps read this file; its last line comes first on their PATH.
      const added = readFileSync(pathFile, "utf8").trim().split("\n");
      expect(added.at(-1)).toBe(rustup);
    } finally {
      rmSync(f.directory, { recursive: true, force: true });
    }
  });
});
