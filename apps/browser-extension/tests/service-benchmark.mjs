import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { collectBatch, pass } from "./recovery-metrics.mjs";

const dir = mkdtempSync(join(tmpdir(), "local-services-"));
const worker = resolve(".output/chrome-mv3/background.js");
const output = process.argv[2] ?? join(tmpdir(), "service-results.json");
const env = {
  ...process.env,
  NO_PROXY: "127.0.0.1",
  RECOVERY_BENCH: "services",
  RECOVERY_BUILD: resolve(".output/chrome-mv3"),
};
function run(command, args) {
  const result = spawnSync(command, args, { env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(`${command} failed`);
}
function validServiceResult(row, delay) {
  const t = row.timings;
  return (
    row.tokenInvalid &&
    row.emails === 1 &&
    row.transport === "MV3" &&
    row.executor === "rotation-web" &&
    row.model === "reset-cua/deepsets-int8-v1" &&
    t.changed - t.submissions >= delay - 1 &&
    t.changed <= t.attempts &&
    row.extensionRecovery &&
    Number.isFinite(t.inboxRead)
  );
}
function suite(name, delay, start, count) {
  const log = join(dir, `${name}.log`);
  const args = [
    "test",
    "reset-benchmark.spec.ts",
    "--workers=1",
    "--reporter=line",
    `--output=${join(dir, name)}`,
  ];
  if (delay)
    args.push(
      "--grep",
      "case (" +
        Array.from({ length: count }, (_, i) => start + i).join("|") +
        ")$",
    );
  const test = spawnSync("../../node_modules/.bin/playwright", args, {
    env: { ...env, AUTH_COMMIT_DELAY_MS: String(delay) },
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  });

  // Keep browser and SMTP diagnostics out of durable reports.
  writeFileSync(log, test.stdout ?? "", { mode: 0o600 });
  const stats = collectBatch(log, start, count);
  if (test.error || test.status !== 0)
    stats.validation.push("Playwright failed");
  const bad = [],
    unreconciled = [];
  for (const row of stats.rows) {
    const verified = pass(row) && row.accountViews === 1 && row.seq === 10;
    if (row.changed && !verified) unreconciled.push(row.idCase);
    if (!verified || !validServiceResult(row, delay)) bad.push(row.idCase);
  }
  console.log(name, {
    verified: stats.successes,
    total: count,
    bad,
    unreconciled,
    validation: stats.validation,
    ms: stats.successMs,
  });
  const ok = stats.validation.length === 0 && bad.length === 0;
  if (!ok) process.exitCode = 1;
  return { ok, delay, bad, unreconciled, ...stats };
}
try {
  if (!env.AUTH_PYTHON || !isAbsolute(env.AUTH_PYTHON))
    throw Error(
      "Set AUTH_PYTHON to the absolute path of a provisioned test interpreter. See architecture-benchmark.md.",
    );
  run(env.AUTH_PYTHON, [
    "-I",
    "-c",
    "from importlib.metadata import version; import sys; sys.exit(any(version(k)!=v for k,v in (p.split('==') for p in sys.argv[1:])))",
    "Django==5.2.20",
    "django-allauth==65.23.4",
    "django-rest-passwordreset==1.6.0",
    "djangorestframework==3.18.3",
    "fastapi-users[sqlalchemy]==15.0.5",
    "fastapi==0.169.1",
    "aiosqlite==0.22.1",
    "uvicorn==0.58.0",
    "Flask-Security-Too==5.9.4",
    "Flask==3.1.3",
    "Flask-Mail==0.10.0",
    "Flask-SQLAlchemy==3.1.1",
  ]);
  run(env.MAILPIT ?? "mailpit", ["version"]);
  if (env.PREBUILT_ROTATION !== "1")
    run("cargo", [
      "build",
      "--target-dir",
      resolve("../../target"),
      "-p",
      "opensesame-rotation-web",
      "--example",
      "loopback_recovery",
    ]);
  run("npm", ["run", "build"]);
  const report = {
    worker: createHash("sha256").update(readFileSync(worker)).digest("hex"),
    scope:
      "Disposable loopback accounts. The extension requests recovery. Test mail and explicit user consent are simulated. Installed MV3 changes and verifies. Host and backup adapters are doubles. Latencies exclude provisioning and token reuse check.",
    normal: suite("normal", 0, 200, 32),
    slow: suite("slow", 1000, 210, 4),
  };
  writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
  console.log("Saved", output);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
