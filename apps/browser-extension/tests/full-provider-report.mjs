// Use after building the extension and setting up the local fixture dependencies.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { batch, pass } from "./recovery-metrics.mjs";

const suites = [
  ["new", "providers", 234, 14, 0],
  ["references", "services", 200, 34, 0],
  ["slow", "services", 210, 4, 1000],
];
const temp = mkdtempSync(join(tmpdir(), "full-reset-"));
const rows = [];
const failures = [];
function run([group, mode, start, count, delay]) {
  const prefix = process.argv[3];
  let log;
  if (prefix) {
    log = `${prefix}-${group}.log`;
  } else {
    log = join(temp, `${group}.log`);
    const ids = Array.from({ length: count }, (_, index) => start + index);
    const child = spawnSync(
      "../../node_modules/.bin/playwright",
      [
        "test",
        "reset-benchmark.spec.ts",
        "--reporter=line",
        "--fully-parallel",
        "--workers=3",
        `--output=${join(temp, group)}`,
        "--grep",
        `case (${ids.join("|")})$`,
      ],
      {
        encoding: "utf8",
        maxBuffer: 8 * 1024 * 1024,
        env: {
          ...process.env,
          NO_PROXY: "127.0.0.1",
          RECOVERY_BENCH: mode,
          AUTH_COMMIT_DELAY_MS: String(delay),
        },
      },
    );
    if (child.error) throw child.error;
    writeFileSync(log, child.stdout, { mode: 0o600 });
    if (child.status !== 0) failures.push(group);
  }
  const data = batch(log, start, count);
  for (const row of data.rows) {
    const guided = row.idCase >= 234 && row.idCase % 2 === 1;
    const valid = validOutcome(row, guided, delay);
    if (!valid) failures.push(row.idCase);
    rows.push({ ...row, group, valid, guided, totalMs: row.ms + row.guideMs });
  }
}

function checkDurations(row) {
  for (const duration of [row.ms, row.guideMs]) {
    assert(
      Number.isFinite(duration) && duration >= 0,
      `Invalid duration for case ${row.idCase}`,
    );
  }
}

function validOutcome(row, guided, delay) {
  checkDurations(row);
  const t = row.timings;
  return (
    pass(row) &&
    row.seq === 10 &&
    row.tokenInvalid &&
    row.emails === 1 &&
    row.accountViews === 1 &&
    row.transport === "MV3" &&
    row.executor === "rotation-web" &&
    row.extensionRecovery &&
    row.model === "reset-cua/deepsets-int8-v1" &&
    t.changed - t.submissions >= delay - 1 &&
    t.changed <= t.attempts &&
    (!guided ||
      (row.guideMs > 0 && t.workspace < t.menu && t.menu < t.requests))
  );
}

function summarize(records) {
  const times = records.map((r) => r.totalMs).sort((a, b) => a - b);
  const median =
    (times[Math.floor((times.length - 1) / 2)] +
      times[Math.floor(times.length / 2)]) /
    2;
  return {
    count: records.length,
    passed: records.filter((r) => r.valid).length,
    median,
    p95: times[Math.ceil(0.95 * times.length) - 1],
    over10s: times.filter((t) => t > 10000).length,
    unreconciled: records
      .filter((r) => r.changed && !pass(r))
      .map((r) => r.idCase),
  };
}

try {
  for (const suite of suites) run(suite);
  const summary = {};
  for (const group of ["references", "new", "slow"])
    summary[group] = summarize(rows.filter((row) => row.group === group));
  summary.guided = summarize(rows.filter((row) => row.guided));
  summary.all = summarize(rows);
  const digest = (file) =>
    createHash("sha256").update(readFileSync(file)).digest("hex");
  const report = {
    scope:
      "Desktop Chrome. A disposable local account per run. Three concurrent workers. Guided cases include the simulated person's choices after workspace sign-in. No live mailbox or human timing. Email approval, Host service and backup storage use test adapters. Timing excludes setup and ticket reuse audit. Guided is a subset of new.",
    source: process.argv[3] ? "saved logs" : "local run",
    build: process.argv[3] ? null : digest(".output/chrome-mv3/background.js"),
    summary,
    failures,
    rows,
  };
  writeFileSync(
    process.argv[2] ?? join(tmpdir(), "full-reset-results.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(summary);
  assert.deepEqual(failures, []);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
