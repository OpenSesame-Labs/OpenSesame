import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { runLanes } from "./ci-run-lanes.mjs";
import {
  HUB_TESTS,
  isInfraPath,
  planUnitTests,
  reverseImports,
  testsReaching,
  vitestScript,
} from "./ci-scoped-tests.mjs";
import { describePlans, unitTestCommands } from "./ci-unit-commands.mjs";

function scratch() {
  const root = fs.mkdtempSync(join(tmpdir(), "scoped-"));
  onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

const nodes = [{ name: "@t/a", dir: "packages/a" }];
const setup = 'export default { test: { setupFiles: ["./src/setup.ts"] } };\n';
function workspace(files, test = "vitest run") {
  const root = scratch();
  const manifest = JSON.stringify({ name: nodes[0].name, scripts: { test } });
  for (const [path, text] of Object.entries({
    "package.json": manifest,
    ...files,
  })) {
    const file = join(root, nodes[0].dir, path);
    fs.mkdirSync(dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return root;
}

const plan = (root, paths) =>
  planUnitTests({
    root,
    nodes,
    packages: ["@t/a"],
    paths,
    isDoc: (path) => path.endsWith(".md"),
  })[0];

describe("ci scoped tests", () => {
  it("reads a plain vitest script and the chain after it", () => {
    expect(vitestScript("vitest run")).toEqual({ rest: undefined });
    expect(vitestScript("vitest run --maxWorkers=4 && node --test x")).toEqual({
      rest: "node --test x",
    });
    expect(vitestScript("tsx run.ts")).toBeNull();
  });

  it("treats manifests, configs and lockfiles as infrastructure", () => {
    for (const path of [
      "packages/a/package.json",
      "package-lock.json",
      "packages/a/tsconfig.json",
      "packages/a/vitest.config.ts",
      "packages/a/vite.config.ts",
    ]) {
      expect(isInfraPath(path), path).toBe(true);
    }
    expect(isInfraPath("packages/a/src/x.ts")).toBe(false);
  });

  it("runs the whole suite when the script is not plain vitest or infrastructure changed", () => {
    const root = workspace(
      {
        "src/x.ts": "export const x = 1;\n",
      },
      "node run.mjs",
    );
    expect(plan(root, ["packages/a/src/x.ts"]).mode).toBe("full");
    const plain = workspace({
      "vitest.config.ts": "export default {};\n",
      "src/x.ts": "export const x = 1;\n",
    });
    expect(plan(plain, ["packages/a/package.json"]).mode).toBe("full");
    expect(plan(plain, ["packages/a/src/x.ts"]).mode).toBe("scoped");
  });

  it("runs the whole suite when a changed file is imported by the test setup", () => {
    const root = workspace({
      "vitest.config.ts": setup,
      "src/setup.ts": 'import "./shared.js";\n',
      "src/shared.ts": "export {};\n",
    });
    const entry = plan(root, ["packages/a/src/shared.ts"]);
    expect(entry.mode).toBe("full");
    expect(entry.why).toContain("setup");
  });

  it("always names the tests that read the filesystem, and skips deleted files", () => {
    const root = workspace({
      "src/x.ts": "export const x = 1;\n",
      "src/ledger.test.ts": 'import { readFileSync } from "node:fs";\n',
      "src/x.test.ts": 'import "./x.js";\n',
    });
    const entry = plan(root, ["packages/a/src/x.ts", "packages/a/src/gone.ts"]);
    expect(entry.structural).toEqual(["src/ledger.test.ts"]);
    expect(entry.related).toEqual(["packages/a/src/x.ts"]);
  });

  it("follows a hub's tests a few steps, not the whole suite", () => {
    const files = {
      "src/hub.ts": "export const hub = 1;\n",
      "src/near.ts": 'import { hub } from "./hub.js";\n',
      "src/near.test.ts": 'import "./near.js";\n',
    };
    for (let i = 0; i < HUB_TESTS + 1; i += 1) {
      files[`src/mid${i}.ts`] = 'import "./near.js";\n';
      files[`src/mid${i}.test.ts`] = `import "./mid${i}.js";\n`;
    }
    files["src/direct.test.ts"] = 'import "./hub.js";\n';
    const root = workspace(files);
    const entry = plan(root, ["packages/a/src/hub.ts"]);
    expect(entry.hubs).toEqual(["packages/a/src/hub.ts"]);
    expect(entry.related).toEqual([]);
    expect(entry.hubTests).toContain("src/direct.test.ts");
    expect(entry.hubTests).toContain("src/near.test.ts");
    expect(entry.hubTests.length).toBeLessThan(HUB_TESTS);
    const reverse = reverseImports(root, nodes);
    expect(
      testsReaching(reverse, "packages/a/src/hub.ts", "packages/a").size,
    ).toBeGreaterThan(HUB_TESTS);
  });

  it("maps a snapshot to its test", () => {
    const root = workspace({
      "src/x.test.ts": "export {};\n",
    });
    expect(
      plan(root, ["packages/a/src/__snapshots__/x.test.ts.snap"]).related,
    ).toEqual(["packages/a/src/x.test.ts"]);
  });
});

describe("ci scoped tests, test setup", () => {
  it("does not follow a type-only import out of the test setup", () => {
    const root = workspace({
      "vitest.config.ts": setup,
      "src/setup.ts":
        'import type { Shape } from "./types.js";\nimport "./runtime.js";\nexport type { Other } from "./other.js";\n',
      "src/types.ts": "export type Shape = {};\n",
      "src/other.ts": "export type Other = {};\n",
      "src/runtime.ts": "export {};\n",
    });
    expect(plan(root, ["packages/a/src/types.ts"]).mode).toBe("scoped");
    expect(plan(root, ["packages/a/src/other.ts"]).mode).toBe("scoped");
    expect(plan(root, ["packages/a/src/runtime.ts"]).mode).toBe("full");
  });
});

const scoped = {
  ...nodes[0],
  mode: "scoped",
  related: ["packages/a/src/x.ts"],
  hubs: [],
  hubTests: [],
  structural: ["src/ledger.test.ts"],
  extra: "node --test t/*.mjs",
  extraRuns: true,
};

const full = { name: "@t/w", dir: "packages/w", mode: "full", why: "manifest" };
const commandsFor = (...plans) => unitTestCommands("/r", [], plans);
describe("ci unit commands", () => {
  it("runs every package whole when the diff could not be read", () => {
    const commands = unitTestCommands("/r", ["@t/a", "@t/b"], undefined);
    expect(commands).toHaveLength(1);
    expect(commands[0].args).toEqual(
      expect.arrayContaining(["--filter=@t/a", "--filter=@t/b"]),
    );
  });

  it("runs full packages through one turbo call and scoped ones by test", () => {
    const [whole, related, named, extra] = commandsFor(full, scoped);
    expect(whole.args).toEqual(
      "exec -- turbo run test --concurrency=1 --filter=@t/w".split(" "),
    );
    expect(related.args).toEqual(
      "exec -w @t/a -- vitest related /r/packages/a/src/x.ts --run --passWithNoTests".split(
        " ",
      ),
    );
    expect(named.args).toContain("src/ledger.test.ts");
    expect(extra.args.slice(-3)).toEqual(["sh", "-c", scoped.extra]);
  });

  it("skips the rest of a vitest chain when nothing under the package changed", () => {
    const commands = commandsFor({ ...scoped, extraRuns: false });
    expect(commands.some((c) => c.args.includes("sh"))).toBe(false);
  });

  it("names a hub's depth in a note and omits the related call when nothing is related", () => {
    const commands = commandsFor({
      ...scoped,
      related: [],
      hubs: ["packages/a/src/hub.ts"],
      hubTests: ["src/near.test.ts"],
    });
    expect(commands.some((c) => c.args.includes("related"))).toBe(false);
    expect(commands[0].note).toContain("packages/a/src/hub.ts");
    expect(commands[0].args).toContain("src/near.test.ts");
  });

  it("runs nothing for a package without tests", () => {
    expect(commandsFor({ name: "@t/n", dir: "p/n", mode: "none" })).toEqual([]);
  });

  it("describes each plan", () => {
    expect(describePlans([full])).toEqual(["unit tests: @t/w full (manifest)"]);
    expect(describePlans(undefined)).toEqual([]);
  });
});

describe("ci run lanes", () => {
  const node = (code) => ({ command: process.execPath, args: ["-e", code] });
  it.each([
    ["passes when every lane passes", [[node("")], [node(""), node("")]], 0],
    [
      "stops a lane at its first failure",
      [[node("process.exit(2)"), node("process.exit(9)")]],
      2,
    ],
    [
      "fails a command that cannot start",
      [[{ command: "definitely-not-a-command-xyz", args: [] }]],
      1,
    ],
    ["passes with no lanes", [], 0],
  ])("%s", async (_, lanes, status) => {
    expect(await runLanes(lanes)).toBe(status);
  });

  it("fails with the failing status, and runs the other lane to its end", async () => {
    const cwd = scratch();
    const finish = node('require("node:fs").writeFileSync("marker", "done")');
    const status = await runLanes([
      [node("process.exit(3)")],
      [node("setTimeout(() => process.exit(0), 50)"), { ...finish, cwd }],
    ]);
    expect(status).toBe(3);
    expect(fs.readFileSync(join(cwd, "marker"), "utf8")).toBe("done");
  });
});
