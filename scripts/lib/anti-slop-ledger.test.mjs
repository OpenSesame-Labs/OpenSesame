import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  aggregateDiagnostics,
  compareLedger,
  ledgerFromCounts,
  serializeLedger,
  tightenLedger,
} from "./anti-slop-ledger.mjs";

import { readRelocationMap, relocateBaseline } from "./relocate-baseline.mjs";

const TYPEOF = "anti-slop/no-runtime-typeof";
const SAFETY = "anti-slop/require-safety-comment-for-type-assertion";

/** file -> rule -> count, as the gate measures it. */
const measured = (files) =>
  new Map(
    Object.entries(files).map(([file, rules]) => [
      file,
      new Map(Object.entries(rules)),
    ]),
  );

describe("aggregateDiagnostics", () => {
  it("counts findings per file and rule, and sets directives and unknowns apart", () => {
    const finding = (filename, rule, line) => ({
      message: "…",
      code: `anti-slop(${rule})`,
      severity: "error",
      filename,
      labels: [{ span: { line } }],
    });
    const { counts, unusedDirectives, unrecognized } = aggregateDiagnostics([
      finding("./a.ts", "no-runtime-typeof", 1),
      finding("a.ts", "no-runtime-typeof", 9),
      finding("a.ts", "require-safety-comment-for-type-assertion", 4),
      {
        message: "Unused eslint-disable directive (no problems were reported).",
        severity: "error",
        filename: "b.mjs",
        labels: [{ span: { line: 15 } }],
      },
      { message: "Expected `,`", severity: "error", filename: "c.ts" },
    ]);
    expect(ledgerFromCounts(counts)).toEqual({
      "a.ts": { [TYPEOF]: 2, [SAFETY]: 1 },
    });
    expect(unusedDirectives).toEqual(["b.mjs:15"]);
    expect(unrecognized).toEqual(["c.ts: Expected `,`"]);
  });
});

const counts = (count, file = "a.ts") => ({ [file]: { [TYPEOF]: count } });

const increase = (allowed, count) => ({
  file: "a.ts",
  rule: TYPEOF,
  allowed,
  count,
  kind: "increase",
});

describe("compareLedger", () => {
  const compare = (actual, baseline) =>
    compareLedger(measured(actual), baseline);
  it("passes a tree that matches its ledger", () => {
    expect(compare(counts(2), counts(2))).toEqual({
      regressions: [],
      improvements: [],
    });
  });
  it("fails a count above its recorded number", () => {
    const { regressions } = compare(counts(3), counts(2));
    expect(regressions).toEqual([increase(2, 3)]);
  });
  it("fails a file the ledger does not name", () => {
    const { regressions } = compare(counts(1, "new.ts"), {});
    expect(regressions).toEqual([
      { file: "new.ts", rule: TYPEOF, allowed: 0, count: 1, kind: "new-file" },
    ]);
  });
  it("fails a rule the ledger does not name for a recorded file", () => {
    const actual = { "a.ts": { [TYPEOF]: 1, [SAFETY]: 1 } };
    const { regressions } = compare(actual, counts(1));
    expect(regressions).toEqual([
      { file: "a.ts", rule: SAFETY, allowed: 0, count: 1, kind: "new-rule" },
    ]);
  });
  it("reports a decrease the ledger has not recorded", () => {
    const { regressions, improvements } = compare(counts(1), counts(2));
    expect(regressions).toEqual([]);
    expect(improvements).toEqual([
      { file: "a.ts", rule: TYPEOF, allowed: 2, count: 1 },
    ]);
  });
  it("reports a deleted or cleaned file as an improvement to record", () => {
    const { improvements } = compare({}, counts(1, "gone.ts"));
    expect(improvements).toEqual([
      { file: "gone.ts", rule: TYPEOF, allowed: 1, count: 0 },
    ]);
  });
});

describe("tightenLedger (--update)", () => {
  const tighten = (actual, baseline) =>
    tightenLedger(measured(actual), baseline);
  it("lowers counts and drops entries that reach zero", () => {
    const prior = { "a.ts": { [TYPEOF]: 3, [SAFETY]: 2 } };
    expect(tighten(counts(1), prior).files).toEqual(counts(1));
  });
  it("drops a deleted file", () => {
    const prior = { ...counts(1), "gone.ts": { [SAFETY]: 4 } };
    expect(tighten(counts(1), prior).files).toEqual(counts(1));
  });
  it("refuses to raise a count", () => {
    const result = tighten(counts(2), counts(1));
    expect(result.files).toBeUndefined();
    expect(result.refused).toEqual([increase(1, 2)]);
  });
  it("refuses to add an entry", () => {
    const result = tighten(counts(1, "new.ts"), counts(3));
    expect(result.files).toBeUndefined();
    expect(result.refused.map((r) => r.kind)).toEqual(["new-file"]);
  });
});

describe("serializeLedger", () => {
  it("totals files, violations and each rule", () => {
    const ledger = serializeLedger({
      "a.ts": { [SAFETY]: 1, [TYPEOF]: 2 },
      "b.ts": { [TYPEOF]: 1 },
    });
    expect(ledger.totals).toEqual({
      files: 2,
      violations: 4,
      byRule: { [SAFETY]: 1, [TYPEOF]: 3 },
    });
    expect(Object.keys(ledger.files)).toEqual(["a.ts", "b.ts"]);
  });
});

const moves = () => ({ "a/x.ts": "b/x.ts" });
const gone = () => false;

describe("relocateBaseline", () => {
  const store = { "max-lines": 1726, complexity: 2 };
  it.each([
    [
      "carries a recorded entry to its new path unchanged",
      "store",
      { "a/store.ts": { ...store } },
      { "b/store.ts": store },
      1,
    ],
    ["moves a debt-free file without inventing an entry", "clean", {}, {}, 0],
  ])("%s", (_, name, original, expected, total) => {
    const paths = { [`a/${name}.ts`]: `b/${name}.ts` };
    const result = relocateBaseline(original, paths, gone);
    expect(result.refusals).toEqual([]);
    expect(result.moved).toBe(total);
    expect(result.files).toEqual(expected);
  });

  const recorded = () => ({ "a/x.ts": { "max-lines": 500 } });
  it("leaves unrelated entries alone", () => {
    const original = { ...recorded(), "c/y.ts": { complexity: 1 } };
    expect(relocateBaseline(original, moves(), gone).files["c/y.ts"]).toEqual({
      complexity: 1,
    });
  });

  it("refuses when the old path still exists", () => {
    const exists = (path) => path === "a/x.ts";
    expect(relocateBaseline(recorded(), moves(), exists).refusals).toEqual([
      "a/x.ts: still exists, so this is not a move",
    ]);
  });

  it("refuses to overwrite an entry already at the destination", () => {
    const original = { ...recorded(), "b/x.ts": { "max-lines": 450 } };
    expect(relocateBaseline(original, moves(), gone).refusals).toEqual([
      "b/x.ts: already has a baseline entry",
    ]);
  });
  it("refuses a path mapped to itself", () => {
    const { refusals } = relocateBaseline({}, { "a/x.ts": "a/x.ts" }, gone);
    expect(refusals).toEqual(["a/x.ts: maps to itself"]);
  });
});

describe("readRelocationMap", () => {
  it("reads a moves object", () => {
    expect(readRelocationMap({ moves: moves() })).toEqual(moves());
  });

  it.each([
    [null],
    [{}],
    [{ moves: [] }],
    [{ moves: { "a/x.ts": 3 } }],
    [{ moves: { "/abs/x.ts": "b/x.ts" } }],
    [{ moves: { "a/x.ts": "b\\x.ts" } }],
    [{ moves: { "a\\x.ts": "b/x.ts" } }],
  ])("refuses a malformed map %j", (parsed) => {
    expect(() => readRelocationMap(parsed)).toThrow();
  });
});

it("applies the suite-size exemption to JS tests without weakening other budgets", () => {
  const root = join(import.meta.dirname, "../..");
  const fixture = mkdtempSync(join(tmpdir(), "quality-test-files-"));
  onTestFinished(() => rmSync(fixture, { recursive: true, force: true }));
  const write = (name, text) => writeFileSync(join(fixture, name), text);
  const repeat = (length, line) => Array.from({ length }, (_, i) => line(i));
  const statements = repeat(105, (i) => `const v${i} = ${i};`).join("\n");
  const suite = `describe("fixture", () => {\n${statements}\n});\n`;
  const extensions = ["test", "spec"].flatMap((kind) =>
    ["js", "mjs", "cjs"].map((ext) => `${kind}.${ext}`),
  );
  for (const ext of extensions) write(`suite.${ext}`, suite);
  write("source.mjs", suite);
  write("oversized.test.mjs", suite + "// filler\n".repeat(300));
  const branches = repeat(16, (i) => `x === ${i}`).join(" || ");
  write("complex.test.mjs", `function complex(x) { return ${branches}; }\n`);
  const config = join(root, "tools/quality/oxlint.complexity.jsonc");
  const args = ["--config", config, "--format=json", "--threads=1", fixture];
  const result = spawnSync(join(root, "node_modules/.bin/oxlint"), args, {
    cwd: root,
    encoding: "utf8",
  });
  expect(result.error).toBeUndefined();
  const diagnostics = JSON.parse(result.stdout).diagnostics;
  const codes = (file) =>
    diagnostics
      .filter((entry) => basename(entry.filename) === file)
      .map((entry) => entry.code);
  for (const extension of extensions)
    expect(codes(`suite.${extension}`)).toEqual([]);
  expect(codes("source.mjs")).toEqual(
    expect.arrayContaining([
      "eslint(max-statements)",
      "eslint(max-lines-per-function)",
    ]),
  );
  expect(codes("oversized.test.mjs")).toContain("eslint(max-lines)");
  expect(codes("complex.test.mjs")).toContain("eslint(complexity)");
});
