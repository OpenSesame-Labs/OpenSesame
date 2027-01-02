import {
  cpSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  asset,
  cleanup,
  fresh,
  generator,
  install,
  installer,
  plugin,
  root,
  run,
  skill,
  tree,
  verify,
} from "./install-anti-slop-harness.mjs";

// Each case spawns Node a few times; a loaded CI runner needs more than 5 s.
vi.setConfig({ testTimeout: 30_000 });
afterAll(cleanup);

const copied = (target) =>
  `Copied the anti-slop plugin to ${target}\nConfigure Oxlint with: ${target}/index.ts\n`;
const read = (dir, file) => readFileSync(join(dir, file), "utf8");
const testFile = "rules/no-reflect-get.test.ts";
const modified = (file) =>
  `Modified file: ${file} does not match the digest in MANIFEST.sha256.`;
const missing = (file) =>
  `Missing file: ${file} is listed in MANIFEST.sha256 but is not installed.`;
const extra = (file) =>
  `Extra file: ${file} is installed but is not listed in MANIFEST.sha256.`;
function expectFailure(target, message, args = []) {
  const result = verify(target, args);
  expect(result.status).toBe(1);
  expect(result.stderr).toBe(`${message}\n`);
  return result;
}

describe("the installer", () => {
  it("copies the asset, tests included, and prints exactly what it printed before", () => {
    const { status, stdout, target } = install();
    expect(status).toBe(0);
    expect(stdout).toBe(copied(target));
    expect(tree(target)).toEqual(tree(asset));
    expect(tree(target)).toContain(testFile);
    expect(read(target, "verify.mjs")).toBe(read(asset, "verify.mjs"));
  });

  it("leaves out every test file under --no-tests, and says so", () => {
    const tests = tree(asset).filter((file) => file.endsWith(".test.ts"));
    for (const dir of ["effect/rules", "rules", "shared"]) {
      const sourceTests = tree(plugin, `${dir}/`).filter((file) =>
        file.endsWith(".test.ts"),
      );
      expect(sourceTests.length).toBeGreaterThan(0);
      expect(tests).toEqual(expect.arrayContaining(sourceTests));
    }
    const { status, stdout, target } = install(["--no-tests"]);
    expect(status).toBe(0);
    expect(stdout).toContain(`Copied the anti-slop plugin to ${target}`);
    expect(stdout).toContain(
      `Left out ${tests.length} test files (--no-tests).`,
    );
    expect(stdout).toContain(`node ${target}/verify.mjs --no-tests`);
    expect(tree(target)).toEqual(
      tree(asset).filter((file) => !tests.includes(file)),
    );
    expect(tree(target)).toContain("verify.mjs");
    expect(tree(target)).toContain("MANIFEST.sha256");
  });

  it("still refuses to replace an existing destination", () => {
    const first = install();
    const again = run(installer, ["plugin"], first.cwd);
    expect(again.status).toBe(1);
    expect(again.stderr).toContain("Refusing to overwrite");
  });
});

describe("the installer refuses what it does not understand", () => {
  const unknown = (flag) =>
    `Unknown option "${flag}"; the accepted options are --force and --no-tests.\n`;

  it.each([
    [["plugin", "--no-test"], unknown("--no-test")],
    [["--no-tests=1", "plugin"], unknown("--no-tests=1")],
    [["-f", "plugin"], unknown("-f")],
    [["--help"], unknown("--help")],
    [
      ["one", "two"],
      'Unexpected extra argument "two"; install.mjs takes at most one destination.\n',
    ],
    [
      [""],
      "The destination is an empty string; pass a path or leave it out.\n",
    ],
  ])("%j exits 2 with one sentence and installs nothing", (args, message) => {
    const cwd = fresh("repo");
    const result = run(installer, args, cwd);
    expect(result.status).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe(message);
    expect(readdirSync(cwd)).toEqual([]);
  });

  it("names the first offending argument when there are several", () => {
    const args = ["--nope", "--nada", "a", "b"];
    const result = run(installer, args, fresh("repo"));
    expect(result.status).toBe(2);
    expect(result.stderr).toBe(unknown("--nope"));
  });

  it("still takes its options before or after the destination, and defaults the destination", () => {
    const cwd = fresh("repo");
    expect(run(installer, ["--no-tests", "--force", "a"], cwd).status).toBe(0);
    expect(run(installer, ["b", "--no-tests"], cwd).status).toBe(0);
    expect(tree(join(cwd, "a"))).toEqual(tree(join(cwd, "b")));
    const bare = run(installer, [], cwd);
    const target = join(cwd, "tools", "oxlint", "anti-slop");
    expect(bare.status).toBe(0);
    expect(bare.stdout).toBe(copied(target));
  });
});

describe("the license", () => {
  const text = (dir) => read(dir, "LICENSE");

  it("is the in-repo copy's text, byte for byte", () => {
    expect(text(asset)).toBe(text(plugin));
    expect(text(asset)).toContain("MIT License");
  });

  it("makes a full install the in-repo plugin plus the two files only an install carries", () => {
    const onlyHere = (file) =>
      file === "package.json" || file === "vitest.config.ts";
    const built = (file) =>
      file.startsWith("node_modules/") || file.startsWith(".turbo/");
    const expected = [
      ...tree(plugin).filter((file) => !onlyHere(file) && !built(file)),
      "MANIFEST.sha256",
      "verify.mjs",
    ].sort();
    expect(tree(asset)).toEqual(expected);
    expect(tree(asset)).toContain("LICENSE");
  });

  it("is installed by a full install and by --no-tests", () => {
    for (const args of [[], ["--no-tests"]]) {
      const { target } = install(args);
      expect(text(target)).toBe(text(asset));
    }
  });

  it("is listed in the manifest, which a changed license no longer matches", () => {
    const manifest = read(asset, "MANIFEST.sha256");
    expect(manifest.split("\n")[0]).toMatch(/^[0-9a-f]{64} {2}LICENSE$/u);
    const { target } = install();
    writeFileSync(join(target, "LICENSE"), `${text(target)}\n`);
    expectFailure(target, modified("LICENSE"));
    unlinkSync(join(target, "LICENSE"));
    expect(verify(target).stderr).toBe(`${missing("LICENSE")}\n`);
  });
});

describe("verify.mjs on an install", () => {
  it("accepts a default install", () => {
    const { target } = install();
    const result = verify(target);
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(
      /^anti-slop: \d+ files match MANIFEST\.sha256\.\n$/u,
    );
    expect(result.stderr).toBe("");
  });

  it("accepts a --no-tests install under --no-tests, and the same install without it names the missing tests", () => {
    const { target } = install(["--no-tests"]);
    const accepted = verify(target, ["--no-tests"]);
    expect(accepted.status).toBe(0);
    expect(accepted.stdout).toMatch(
      /test files not expected under --no-tests/u,
    );

    const refused = verify(target);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain(missing(testFile));
    expect(refused.stderr).toContain("node verify.mjs --no-tests");
  });

  it("names a file with one changed byte", () => {
    const { target } = install();
    const file = "rules/no-reflect-get.ts";
    writeFileSync(join(target, file), `${read(target, file)} `);
    const result = expectFailure(target, modified(file));
    expect(result.stdout).toBe("");
  });

  it("names a deleted file", () => {
    const { target } = install();
    const file = "shared/dictionary-types.ts";
    unlinkSync(join(target, file));
    expectFailure(target, missing(file));
  });

  it("names an added file", () => {
    const { target } = install();
    writeFileSync(join(target, "rules", "added.ts"), "export {};\n");
    expectFailure(target, extra("rules/added.ts"));
  });

  it("reports every problem, one sentence each", () => {
    const { target } = install();
    unlinkSync(join(target, "index.ts"));
    writeFileSync(join(target, "extra.ts"), "export {};\n");
    writeFileSync(join(target, "shared", "reflect-method.ts"), "export {};\n");
    const lines = verify(target).stderr.trimEnd().split("\n");
    expect(lines).toEqual([
      missing("index.ts"),
      modified("shared/reflect-method.ts"),
      extra("extra.ts"),
    ]);
  });
});

describe("verify.mjs on a profile, a manifest or an argument it cannot use", () => {
  it("treats a test file in a --no-tests install as extra", () => {
    const { target } = install(["--no-tests"]);
    cpSync(join(asset, testFile), join(target, testFile));
    expectFailure(
      target,
      `Extra file: ${testFile} is a test file, which an install with --no-tests does not contain.`,
      ["--no-tests"],
    );
  });

  it("fails when the manifest is missing", () => {
    const { target } = install();
    unlinkSync(join(target, "MANIFEST.sha256"));
    expectFailure(
      target,
      "MANIFEST.sha256 is missing, so nothing can be verified.",
    );
  });

  it("rejects a manifest that is malformed or reaches outside the directory", () => {
    const { target } = install();
    const digest = "0".repeat(64);
    writeFileSync(
      join(target, "MANIFEST.sha256"),
      [
        "not a line",
        `${digest}  ../outside.ts`,
        `${digest}  index.ts`,
        `${digest}  index.ts`,
        `${digest}  MANIFEST.sha256`,
        "",
      ].join("\n"),
    );
    const lines = verify(target).stderr.split("\n");
    expect(lines).toContain(
      'MANIFEST.sha256 line 1 is not "<sha256>  <path>".',
    );
    expect(lines).toContain(
      "MANIFEST.sha256 line 2 names ../outside.ts, which is not a path inside the plugin directory.",
    );
    expect(lines).toContain(
      "MANIFEST.sha256 line 4 lists index.ts a second time.",
    );
    expect(lines).toContain("MANIFEST.sha256 line 5 lists itself.");
  });

  it("rejects an unknown argument with a usage line", () => {
    const { target } = install();
    const result = verify(target, ["--nope"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toBe("Usage: node verify.mjs [--no-tests]\n");
  });
});

describe("MANIFEST.sha256", () => {
  it("is one sorted `<sha256>  <path>` line per shipped file, LF only, none for itself", () => {
    const lines = read(asset, "MANIFEST.sha256");
    expect(lines.endsWith("\n")).toBe(true);
    expect(lines).not.toContain("\r");
    const rows = lines.slice(0, -1).split("\n");
    for (const row of rows)
      expect(row).toMatch(/^[0-9a-f]{64} {2}[A-Za-z0-9._/-]+$/u);
    const paths = rows.map((row) => row.slice(66));
    expect(paths).toEqual([...paths].sort((a, b) => (a < b ? -1 : 1)));
    expect(paths).toEqual(
      tree(asset).filter((path) => path !== "MANIFEST.sha256"),
    );
    expect(paths).toContain("verify.mjs");
  });

  it("is current, and the generator says how to fix a stale one", () => {
    const current = run(generator, ["--check"], root);
    expect(current.status).toBe(0);
    expect(current.stdout).toMatch(
      /^MANIFEST\.sha256 is current \(\d+ files\)\.\n$/u,
    );

    const copy = fresh("stale");
    cpSync(asset, copy, { recursive: true });
    const rule = join(copy, "rules", "no-widen-then-assert.ts");
    writeFileSync(rule, `${readFileSync(rule, "utf8")}\n`);
    const stale = run(generator, ["--check", "--dir", copy], root);
    expect(stale.status).toBe(1);
    expect(stale.stderr).toContain("MANIFEST.sha256 is stale");
    expect(stale.stderr).toContain('Run "npm run anti-slop:manifest"');
    expect(stale.stderr).toContain(
      "Modified file: rules/no-widen-then-assert.ts",
    );

    const written = run(generator, ["--dir", copy], root);
    expect(written.status).toBe(0);
    expect(run(generator, ["--check", "--dir", copy], root).status).toBe(0);
  });
});

describe("a skill without the plugin source beside it", () => {
  it("says so and installs nothing", () => {
    const copy = join(fresh("alone"), "skills", "install-anti-slop");
    cpSync(skill, copy, { recursive: true });
    const cwd = fresh("repo");
    const result = run(join(copy, "scripts", "install.mjs"), ["out"], cwd);
    expect(result.stderr).toContain("The plugin source is missing");
    expect([result.status, tree(cwd)]).toEqual([1, []]);
  });
});

describe("a skill that ships test-only fixtures", () => {
  it("leaves them out under --no-tests and still verifies both profiles", () => {
    const checkout = fresh("checkout");
    const skillCopy = join(checkout, "skills", "install-anti-slop");
    cpSync(skill, skillCopy, { recursive: true });
    const shipped = join(checkout, "tools", "oxlint", "anti-slop");
    cpSync(plugin, shipped, { recursive: true });
    mkdirSync(join(shipped, "fixtures"));
    writeFileSync(join(shipped, "fixtures", "case.json"), "{}\n");
    writeFileSync(join(shipped, "rules", "extra.spec.ts"), "export {};\n");
    const copied = join(skillCopy, "scripts", "manifest.mjs");
    expect(run(copied, [], skillCopy).status).toBe(0);

    const cwd = fresh("repo");
    const full = run(join(skillCopy, "scripts", "install.mjs"), ["full"], cwd);
    expect(full.status).toBe(0);
    expect(tree(join(cwd, "full"))).toContain("fixtures/case.json");
    expect(verify(join(cwd, "full")).status).toBe(0);

    const lean = run(
      join(skillCopy, "scripts", "install.mjs"),
      ["lean", "--no-tests"],
      cwd,
    );
    expect(lean.status).toBe(0);
    const files = tree(join(cwd, "lean"));
    expect(
      files.filter((file) => /fixtures|\.spec\.|\.test\./u.test(file)),
    ).toEqual([]);
    expect(verify(join(cwd, "lean"), ["--no-tests"]).status).toBe(0);
  });
});
