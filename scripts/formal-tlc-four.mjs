#!/usr/bin/env node
/**
 * Run TLC on every model under spec/formal-verification. A `*Buggy.cfg` beside
 * a model is its negative control and must violate the law it names. Logs go
 * to TLC_LOG_DIR when it is set.
 */
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { configuredInvariants, validateLedger } from "./formal/ledger.mjs";
import {
  pooled,
  runTlc,
  subsystemModels,
  tlcJar,
  verdict,
} from "./formal/tlc.mjs";

const repo = resolve(import.meta.dirname, "..");
const logDir = process.env.TLC_LOG_DIR;
const jar = tlcJar();
const models = subsystemModels(repo);
const jobs = models.flatMap(({ directory, model, buggy }) => {
  const cwd = join(repo, directory);
  const job = { cwd, model, config: `${model}.cfg`, expected: ["passed"] };
  if (!buggy) return [job];
  const config = `${model}Buggy.cfg`;
  const expected = configuredInvariants(
    readFileSync(join(cwd, config), "utf8"),
  );
  return [job, { cwd, model, config, expected }];
});

const metadata = mkdtempSync(join(tmpdir(), "opensesame-tlc-"));
if (logDir) mkdirSync(logDir, { recursive: true });
try {
  await pooled(jobs, async ({ cwd, model, config, expected }) => {
    const result = await runTlc(
      jar,
      cwd,
      model,
      config,
      join(metadata, config),
    );
    if (logDir) writeFileSync(join(logDir, `${config}.log`), result.output);
    const actual = verdict(result);
    const ok = expected.includes(actual);
    console.log(`${ok ? "ok  " : "FAIL"} ${config}: ${actual}`);
    if (ok) return;
    console.error(`expected ${expected.join(" or ")}\n${result.output}`);
    process.exitCode = 1;
  });
} finally {
  rmSync(metadata, { recursive: true, force: true });
}

const ledger = JSON.parse(
  readFileSync(join(repo, "spec/formal-verification/ledger.json"), "utf8"),
);
for (const error of validateLedger(ledger, repo)) {
  console.error(error);
  process.exitCode = 1;
}
